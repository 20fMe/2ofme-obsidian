import { App, debounce, Modal, Notice, Plugin, Setting, TAbstractFile, TFile, TFolder } from 'obsidian';
import { Refused, SignedOut, TryLater, TwoOfMeApi } from './api';
import { addLogo } from './icon';
import { companiesFolder, inside, Notes, peopleFolder } from './notes';
import { TwoOfMeSettingTab } from './settings';
import { DEFAULT_DATA, NoteState, TwoOfMeData } from './state';

const AFTER_LAST_CHANGE = 2 * 60_000;
/** Obsidian saves what you typed up to two seconds later. */
const AFTER_LEAVING = 3_000;
const EVERY_HOUR = 60 * 60_000;
/** More notes than this deleted at once: ask before deleting them in 2ofMe. */
const ASK_ABOVE = 10;

async function hash(text: string): Promise<string> {
	const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
	return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export default class TwoOfMePlugin extends Plugin {
	data!: TwoOfMeData;
	api!: TwoOfMeApi;
	notes!: Notes;
	syncing: Promise<void> | null = null;

	private status!: HTMLElement;
	private settingTab!: TwoOfMeSettingTab;
	private readonly timers = new Map<string, number>();
	private readonly waiting = new Set<string>();
	private sending = false;
	private retry: number | null = null;
	private justDeleted: string[] = [];
	private open: string | null = null;

	async onload() {
		addLogo();
		await this.load_();
		this.api = new TwoOfMeApi(
			this.app,
			() => this.data.server,
			() => this.data.account,
		);
		this.notes = new Notes(this.app, () => this.data);
		this.status = this.addStatusBarItem();
		this.registerDomEvent(this.status, 'click', () => {
			if (this.signedOut) void this.connect();
		});
		this.settingTab = new TwoOfMeSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);
		this.registerObsidianProtocolHandler('2ofme', (params) => void this.connected(params));
		this.addCommand({ id: 'sync-now', name: 'Sync now', callback: () => void this.syncNow() });
		this.register(() => {
			for (const timer of this.timers.values()) window.clearTimeout(timer);
			if (this.retry !== null) window.clearTimeout(this.retry);
		});
		// Obsidian says "created" for every note while it opens, so listen once it is ready.
		this.app.workspace.onLayoutReady(() => {
			this.registerEvent(this.app.vault.on('modify', (file) => this.changed(file)));
			this.registerEvent(this.app.vault.on('delete', (file) => this.deleted(file)));
			this.registerEvent(this.app.vault.on('rename', (file, from) => void this.renamed(file, from)));
			this.registerEvent(this.app.workspace.on('file-open', (file) => this.opened(file)));
			this.registerInterval(window.setInterval(() => void this.sync(), EVERY_HOUR));
			this.opened(this.app.workspace.getActiveFile());
			void this.sync();
		});
	}

	private async load_() {
		this.data = Object.assign(structuredClone(DEFAULT_DATA), (await this.loadData()) as Partial<TwoOfMeData> | null);
	}

	/** Obsidian Sync brought this file from another device. */
	async onExternalSettingsChange() {
		await this.load_();
		this.showStatus();
	}

	save(): Promise<void> {
		return this.saveData(this.data);
	}

	// Signing in

	/** Notes were made, and the sign-in they need is gone. */
	get signedOut(): boolean {
		return this.data.madeFor > 0 && !this.api.connected;
	}

	async connect(): Promise<void> {
		try {
			window.open(await this.api.startSignIn());
		} catch (e) {
			new Notice(e instanceof TryLater ? "2ofMe can't be reached. Try again in a minute." : (e as Error).message);
		}
	}

	private async connected(params: Record<string, string>): Promise<void> {
		try {
			this.data.account = await this.api.finishSignIn(params);
			await this.save();
			new Notice('Connected to 2ofMe.');
			void this.sync();
		} catch (e) {
			new Notice(e instanceof TryLater ? "2ofMe can't be reached. Press Connect again." : (e as Error).message);
		}
		this.settingTab.refresh();
		this.showStatus();
	}

	async disconnect(): Promise<void> {
		await this.api.disconnect();
		if (this.data.madeFor === 0) this.data.account = ''; // no note was made yet: any account can connect
		await this.save();
		this.settingTab.refresh();
		this.showStatus();
	}

	// From 2ofMe to Obsidian

	/** Makes the notes for the level picked, the ones deleted before included. */
	async makeNotes(): Promise<void> {
		await this.syncing;
		this.data.madeFor = this.data.strength;
		await this.syncNow(true);
	}

	async syncNow(again = false): Promise<void> {
		if (!this.api.connected) {
			new Notice('Connect to 2ofMe first, in the plugin’s settings.');
			return;
		}
		if (this.data.madeFor === 0) {
			new Notice('Create your notes first, in the plugin’s settings.');
			return;
		}
		const notice = new Notice('Syncing with 2ofMe…', 0);
		const error = await this.sync(again);
		notice.hide();
		new Notice(error ?? 'Your notes are up to date.');
	}

	/** One at a time. Gives what went wrong, in words, or null. */
	async sync(again = false): Promise<string | null> {
		if (!this.api.connected || this.data.madeFor === 0) return null;
		if (this.syncing) {
			await this.syncing;
			return null;
		}
		let error: string | null = null;
		this.syncing = this.syncOnce(again).catch((e: unknown) => {
			if (!(e instanceof SignedOut || e instanceof TryLater)) console.error('2ofMe: the sync stopped', e);
			error = e instanceof SignedOut ? e.message : e instanceof TryLater ? "2ofMe can't be reached. It tries again by itself." : 'The sync stopped before the end.';
		});
		await this.syncing;
		this.syncing = null;
		await this.save();
		this.settingTab.refresh();
		this.showStatus();
		return error;
	}

	private async syncOnce(again: boolean): Promise<void> {
		const started = Date.now();
		await this.notes.find();
		const [people, companies] = await Promise.all([
			this.api.people(this.data.madeFor),
			this.api.companies(this.data.madeFor),
		]);
		await this.notes.write(people, companies, again);
		// What was written while there was no connection, or just before Obsidian closed.
		for (const [id, note] of Object.entries(this.data.peopleNotes)) {
			const file = this.notes.file(note);
			if (file && file.stat.mtime >= this.data.lastSync - AFTER_LAST_CHANGE && !this.timers.has(id)) this.waiting.add(id);
		}
		this.data.lastSync = started;
		void this.sendWaiting();
	}

	// From Obsidian to 2ofMe

	/** Whose note this is, when its text goes to 2ofMe. */
	private personOf(file: TAbstractFile | null): string | null {
		if (!(file instanceof TFile) || !inside(file.path, peopleFolder(this.data))) return null;
		return Object.entries(this.data.peopleNotes).find(([, note]) => note.path === file.path)?.[0] ?? null;
	}

	private sendIn(id: string, wait: number): void {
		window.clearTimeout(this.timers.get(id));
		this.timers.set(
			id,
			window.setTimeout(() => {
				this.timers.delete(id);
				this.waiting.add(id);
				void this.sendWaiting();
			}, wait),
		);
	}

	private changed(file: TAbstractFile): void {
		const id = this.personOf(file);
		if (!id) return;
		this.sendIn(id, id === this.open ? AFTER_LAST_CHANGE : AFTER_LEAVING);
		this.showStatus();
	}

	private opened(file: TFile | null): void {
		const id = this.personOf(file);
		if (this.open && this.open !== id) this.sendIn(this.open, AFTER_LEAVING);
		this.open = id;
		this.showStatus();
	}

	private async sendWaiting(): Promise<void> {
		if (this.sending || !this.api.connected) return;
		this.sending = true;
		if (this.retry !== null) window.clearTimeout(this.retry);
		this.retry = null;
		try {
			for (const id of [...this.data.toDelete]) {
				await this.api.deleteNote(id);
				this.data.toDelete.remove(id);
				await this.save();
			}
			for (let id = first(this.waiting); id; id = first(this.waiting)) {
				await this.sendOne(id);
				this.waiting.delete(id);
			}
		} catch (e) {
			if (e instanceof TryLater) {
				this.retry = window.setTimeout(() => void this.sendWaiting(), e.seconds * 1000);
			} else if (!(e instanceof SignedOut)) {
				console.error('2ofMe: a note was not sent', e);
			}
		} finally {
			this.sending = false;
			this.showStatus();
		}
	}

	private async sendOne(id: string): Promise<void> {
		const note = this.data.peopleNotes[id];
		const file = this.notes.file(note);
		if (!note || !file || !inside(file.path, peopleFolder(this.data))) return;
		const text = await this.notes.text(file);
		const now = text ? await hash(text) : undefined;
		if (now === note.sent || (now && now === note.refused)) return;
		try {
			if (text) await this.api.saveNote(id, text);
			else await this.api.deleteNote(id);
			note.sent = now;
			note.sentAt = Date.now();
			delete note.refused;
		} catch (e) {
			if (!(e instanceof Refused)) throw e;
			note.refused = now;
			new Notice(`${file.basename}: ${e.message}`);
		}
		await this.save();
		this.showStatus();
	}

	// Deleted, moved and renamed

	private deleted(file: TAbstractFile): void {
		const people = Object.entries(this.data.peopleNotes);
		for (const [id, note] of people.filter(([, n]) => n.path === file.path)) {
			window.clearTimeout(this.timers.get(id));
			this.timers.delete(id);
			this.waiting.delete(id);
			note.deleted = true;
			if (note.sent) this.justDeleted.push(id);
			this.askThenDelete();
		}
		for (const note of Object.values(this.data.companyNotes)) if (note.path === file.path) note.deleted = true;
	}

	/** A folder deleted says so note by note: wait for the last one, then count. */
	private readonly askThenDelete = debounce(() => void this.deleteThere(), 1500, true);

	private async deleteThere(): Promise<void> {
		const gone = this.justDeleted;
		this.justDeleted = [];
		await this.notes.find(); // one that is back, or was only moved, is not deleted
		const ids = gone.filter((id) => this.data.peopleNotes[id]?.deleted && !this.notes.file(this.data.peopleNotes[id]));
		if (ids.length <= ASK_ABOVE || (await new DeleteModal(this.app, ids.length).answer())) {
			for (const id of ids) {
				const note = this.data.peopleNotes[id];
				if (!note || this.notes.file(note)) continue; // restored while the question was open
				this.data.toDelete.push(id);
				delete note.sent;
				delete note.sentAt;
			}
		}
		await this.save();
		void this.sendWaiting();
	}

	private async renamed(file: TAbstractFile, from: string): Promise<void> {
		const moved = (path: string) => (path === from ? file.path : inside(path, from) ? file.path + path.slice(from.length) : path);
		if (file instanceof TFolder) {
			// The folder renamed in Obsidian: the settings follow.
			const people = moved(peopleFolder(this.data)).split('/');
			const companies = moved(companiesFolder(this.data)).split('/');
			const [p, c] = [people.pop(), companies.pop()];
			if (p && c && people.length && people.join('/') === companies.join('/')) {
				Object.assign(this.data, { folder: people.join('/'), people: p, companies: c });
			}
		}
		const all: NoteState[] = [...Object.values(this.data.peopleNotes), ...Object.values(this.data.companyNotes)];
		for (const note of all) note.path = moved(note.path);
		await this.save();
	}

	// The status bar

	private showStatus(): void {
		const note = this.open ? this.data.peopleNotes[this.open] : undefined;
		let words = '';
		if (this.signedOut) words = 'Sign in to 2ofMe again';
		else if (this.open && this.waiting.has(this.open)) words = 'Not sent to 2ofMe yet';
		else if (note?.refused) words = 'Not sent to 2ofMe';
		else if (this.open && this.timers.has(this.open)) words = ''; // written since, and not sent
		else if (note?.sent && note.sentAt) words = `Sent to 2ofMe ${when(note.sentAt)}`;
		this.status.setText(words);
		this.status.toggleClass('mod-clickable', this.signedOut);
	}
}

function first(ids: Set<string>): string | undefined {
	return ids.values().next().value;
}

function when(time: number): string {
	const at = new Date(time);
	return at.toDateString() === new Date().toDateString()
		? `at ${at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
		: `on ${at.toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
}

class DeleteModal extends Modal {
	private yes = false;

	constructor(
		app: App,
		private readonly count: number,
	) {
		super(app);
	}

	answer(): Promise<boolean> {
		return new Promise((resolve) => {
			this.onClose = () => resolve(this.yes);
			this.open();
		});
	}

	onOpen(): void {
		this.setTitle(`Also delete these ${this.count} notes from 2ofMe?`);
		this.contentEl.createEl('p', { text: 'You deleted them in Obsidian. What 2ofMe learned from them goes too.' });
		new Setting(this.contentEl)
			.addButton((b) => b.setButtonText('Keep them in 2ofMe').onClick(() => this.close()))
			.addButton((b) =>
				b
					.setButtonText('Delete from 2ofMe')
					.setWarning()
					.onClick(() => {
						this.yes = true;
						this.close();
					}),
			);
	}
}
