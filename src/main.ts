import { App, debounce, Modal, Notice, Platform, Plugin, Setting, TAbstractFile, TFile, TFolder } from 'obsidian';
import { Refused, SignedOut, TryLater, TwoOfMeApi } from './api';
import { addLogo } from './icon';
import { Changed, companiesFolder, inside, Notes, peopleFolder } from './notes';
import { TwoOfMeSettingTab } from './settings';
import { add, DEFAULT_DATA, loadDevice, newDevice, NoteState, saveDevice, ThisDevice, TwoOfMeData, UNSURE } from './state';

const AFTER_LAST_CHANGE = 2 * 60_000;
/** Obsidian saves what you typed up to two seconds later. */
const AFTER_LEAVING = 3_000;
const EVERY_HOUR = 60 * 60_000;
/** A folder deleted, or a note moved by another program, says so piece by piece: wait for the last one, then count. */
const AFTER_DELETING = 10_000;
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

	private device!: ThisDevice;
	private status!: HTMLElement;
	private settingTab!: TwoOfMeSettingTab;
	private readonly timers = new Map<string, number>();
	private syncing: Promise<string | null> | null = null;
	private sending: Promise<void> | null = null;
	/** Asked to send while already sending: look once more after. */
	private sendAgain = false;
	private retry: number | null = null;
	/** 2ofMe asked to wait until then. */
	private notBefore = 0;
	private question: DeleteModal | null = null;
	private open: string | null = null;
	private toldSignedOut = false;
	/** People whose note no longer says it is theirs, or can't be read: its text stays here. */
	private readonly unreadable = new Set<string>();
	private closed = false;

	async onload() {
		addLogo();
		await this.load_();
		this.api = new TwoOfMeApi(this.app, () => this.data.account);
		this.notes = new Notes(
			this.app,
			() => this.data,
			(id) => {
				this.device.gone.remove(id);
				this.device.toDelete.remove(id);
				add(this.device.toSend, id);
			},
		);
		this.status = this.addStatusBarItem();
		this.registerDomEvent(this.status, 'click', () => {
			if (this.signedOut) void this.connect();
		});
		this.settingTab = new TwoOfMeSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);
		this.registerObsidianProtocolHandler('2ofme', (params) => void this.connected(params));
		this.addCommand({ id: 'sync-now', name: 'Sync now', callback: () => void this.syncNow() });
		this.register(() => this.stop());
		// Obsidian says "created" for every note while it opens, so listen once it is ready.
		this.app.workspace.onLayoutReady(() => {
			this.registerEvent(this.app.vault.on('create', () => this.lookAgain()));
			this.registerEvent(this.app.vault.on('modify', (file) => this.changed(file)));
			this.registerEvent(this.app.vault.on('delete', (file) => this.deleted(file)));
			this.registerEvent(this.app.vault.on('rename', (file, from) => void this.renamed(file, from)));
			this.registerEvent(this.app.workspace.on('file-open', (file) => this.opened(file)));
			this.registerInterval(window.setInterval(() => void this.sync(), EVERY_HOUR));
			this.opened(this.app.workspace.getActiveFile());
			// Obsidian closed before it was known how many were deleted, or before the answer.
			if (this.device.gone.length) this.askThenDelete();
			void this.sync();
		});
	}

	/** Turned off: nothing more is read, sent or saved. What is left to do is kept for when it is on again. */
	private stop(): void {
		saveDevice(this.app, this.device);
		this.closed = true;
		for (const timer of this.timers.values()) window.clearTimeout(timer);
		if (this.retry !== null) window.clearTimeout(this.retry);
		this.askThenDelete.cancel();
		this.lookAgain.cancel();
		this.keepSoon.cancel();
		this.question?.close();
	}

	private async load_() {
		this.data = Object.assign(structuredClone(DEFAULT_DATA), (await this.loadData()) as Partial<TwoOfMeData> | null);
		if (this.device?.account !== this.data.account) this.forAccount(loadDevice(this.app, this.data.account));
	}

	/** Whatever was waiting for another account stays behind. */
	private forAccount(device: ThisDevice): void {
		this.device = device;
		for (const timer of this.timers.values()) window.clearTimeout(timer);
		this.timers.clear();
		this.question?.close();
	}

	/** Obsidian Sync brought this file from another device. */
	async onExternalSettingsChange() {
		await this.load_();
		this.settingTab.refresh();
		this.showStatus();
	}

	async save(): Promise<void> {
		if (this.closed) return;
		saveDevice(this.app, this.device);
		await this.saveData(this.data);
	}

	private readonly keepSoon = debounce(() => saveDevice(this.app, this.device), 100, false);

	/** How many people's notes aren't in 2ofMe as they are here. */
	get waiting(): number {
		return new Set([...this.device.toSend, ...this.device.toDelete]).size;
	}

	/** Notes were made, and the sign-in they need is there. */
	private get ready(): boolean {
		return !this.closed && this.data.madeFor > 0 && this.api.connected;
	}

	// Signing in

	/** Notes were made, and the sign-in they need is gone. */
	get signedOut(): boolean {
		return this.data.madeFor > 0 && !this.api.connected;
	}

	/** A phone has no status bar to say it. */
	private tellSignedOut(): void {
		if (!Platform.isMobile || this.toldSignedOut || !this.signedOut) return;
		this.toldSignedOut = true;
		new Notice('Sign in to 2ofMe again, in the plugin’s settings. What you write goes to 2ofMe after that.');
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
			const account = await this.api.finishSignIn(params);
			if (this.data.account !== account) {
				this.data.account = account;
				this.forAccount(newDevice(account));
			}
			this.toldSignedOut = false;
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
		const { data } = this;
		if (!Object.keys(data.peopleNotes).length && !Object.keys(data.companyNotes).length) {
			// No note was made yet: any account can connect.
			data.account = '';
			data.madeFor = 0;
			this.forAccount(newDevice(''));
		}
		await this.save();
		this.settingTab.refresh();
		this.showStatus();
	}

	// From 2ofMe to Obsidian

	/** Makes the notes for the level picked, the ones deleted before included. */
	async makeNotes(): Promise<void> {
		this.data.madeFor = this.data.strength;
		await this.save(); // before the first note: from then on the vault is this account's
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
		for (const [id, timer] of this.timers) {
			window.clearTimeout(timer);
			add(this.device.toSend, id);
		}
		this.timers.clear();
		let error = await this.sync(again);
		await this.sendWaiting();
		if (!error && this.waiting) error = 'Some of your notes haven’t gone to 2ofMe yet. It tries again by itself.';
		notice.hide();
		new Notice(error ?? 'Your notes are up to date.');
	}

	/** One at a time. Gives what went wrong, in words, or null. */
	async sync(again = false): Promise<string | null> {
		if (this.syncing) {
			const error = await this.syncing;
			return again ? this.sync(true) : error;
		}
		if (!this.ready) {
			this.tellSignedOut();
			return null;
		}
		this.syncing = this.syncOnce(again);
		const error = await this.syncing;
		this.syncing = null;
		this.settingTab.refresh();
		this.showStatus();
		void this.sendWaiting();
		return error;
	}

	private async syncOnce(again: boolean): Promise<string | null> {
		try {
			const { data } = this;
			await this.notes.find();
			const [people, companies] = await Promise.all([this.api.people(data.madeFor), this.api.companies(data.madeFor)]);
			if (this.data !== data) throw new Changed();
			const failed = await this.notes.write(people, companies, again);
			for (const p of people) {
				const note = data.peopleNotes[p.person];
				if (!note?.unknown) continue;
				delete note.unknown; // they are in 2ofMe again
				delete note.refused;
				add(this.device.toSend, p.person);
			}
			// What was written while Obsidian was closed, or came from another device.
			for (const [id, note] of Object.entries(data.peopleNotes)) {
				const file = this.notes.person(note);
				if (file && file.stat.mtime !== this.device.seen[id] && !this.timers.has(id)) add(this.device.toSend, id);
			}
			await this.save();
			if (!failed.length) return null;
			const more = failed.length > 3 ? ` and ${failed.length - 3} more` : '';
			return `Couldn't update ${failed.slice(0, 3).join(', ')}${more}. Check the Properties at the top.`;
		} catch (e) {
			if (this.closed) return null;
			// The settings changed on another device meanwhile: once more, with the new ones.
			if (e instanceof Changed) return this.ready ? this.syncOnce(again) : null;
			await this.save();
			if (e instanceof SignedOut) {
				this.tellSignedOut();
				return e.message;
			}
			if (e instanceof TryLater) return "2ofMe can't be reached. It tries again by itself.";
			console.error('2ofMe: the sync stopped', e);
			return 'The sync stopped before the end.';
		}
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
				add(this.device.toSend, id);
				this.keepSoon();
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
		if (this.open && this.open !== id && this.timers.has(this.open)) this.sendIn(this.open, AFTER_LEAVING);
		this.open = id;
		this.showStatus();
	}

	private sendWaiting(): Promise<void> {
		if (this.sending) {
			this.sendAgain = true;
			return this.sending;
		}
		if (!this.ready || Date.now() < this.notBefore) return Promise.resolve();
		this.sending = this.sendAll().finally(() => {
			this.sending = null;
			this.showStatus();
			if (this.sendAgain) {
				this.sendAgain = false;
				void this.sendWaiting();
			}
		});
		return this.sending;
	}

	private async sendAll(): Promise<void> {
		const { device } = this;
		const failed = new Set<string>();
		try {
			// Read again at each step: a note can be deleted, or written, while another is on its way.
			while (this.ready && this.device === device) {
				const gone = device.toDelete.find((id) => !failed.has(id));
				const id = gone ?? device.toSend.find((one) => !failed.has(one));
				if (!id) break;
				try {
					if (gone) await this.deleteOne(id, device);
					// Written again since: it goes now, or when its own wait ends.
					else if (!(await this.sendOne(id, device)) || this.timers.has(id)) device.toSend.remove(id);
				} catch (e) {
					if (e instanceof TryLater || e instanceof SignedOut) throw e;
					failed.add(id); // it waits for the next time, and the others go
					console.error('2ofMe: a note was not sent', e);
				}
			}
		} catch (e) {
			if (e instanceof SignedOut) this.tellSignedOut();
			else if (e instanceof TryLater && !this.closed) {
				if (e.asked) this.notBefore = Date.now() + e.seconds * 1000;
				if (this.retry !== null) window.clearTimeout(this.retry);
				this.retry = window.setTimeout(() => void this.sendWaiting(), e.seconds * 1000);
			}
		}
		await this.save();
	}

	private async deleteOne(id: string, device: ThisDevice): Promise<void> {
		const file = this.notes.person(this.data.peopleNotes[id]);
		const text = file && (await this.notes.text(id, file));
		if (file && text !== '') {
			device.toDelete.remove(id); // put back, or written again, since
			add(device.toSend, id);
			return;
		}
		await this.api.deleteNote(id);
		device.toDelete.remove(id);
		if (this.device !== device) return;
		const note = this.data.peopleNotes[id];
		if (note) {
			delete note.sent;
			delete note.sentAt;
		}
		await this.save();
	}

	/** False when there is nothing to send: 2ofMe has the note as it is now, or it isn't for 2ofMe. */
	private async sendOne(id: string, device: ThisDevice): Promise<boolean> {
		const { data } = this;
		const note = data.peopleNotes[id];
		const file = this.notes.person(note);
		if (!note || !file) return false;
		const { mtime } = file.stat;
		const text = await this.notes.text(id, file);
		if (text === null) {
			this.unreadable.add(id);
			return false;
		}
		this.unreadable.delete(id);
		const now = text ? await hash(text) : undefined;
		if (this.data !== data || this.closed) return true; // look again, with the settings that came
		if (now === note.sent || (now && now === note.refused)) {
			if (now === note.sent) delete note.refused;
			device.seen[id] = mtime;
			return false;
		}
		if (!now) {
			// Emptied: it goes as a deleted one does, counted with the others.
			device.seen[id] = mtime;
			add(device.gone, id);
			this.askThenDelete();
			return false;
		}
		const before = note.sent;
		note.sent = UNSURE; // until 2ofMe says it has it
		await this.save();
		try {
			await this.api.saveNote(id, text);
			note.sent = now;
			note.sentAt = Date.now();
			delete note.refused;
			delete note.unknown;
		} catch (e) {
			if (!(e instanceof Refused)) throw e;
			if (before) note.sent = before;
			else delete note.sent;
			note.refused = now;
			if (e.status === 404) note.unknown = true;
			if (!this.closed) new Notice(`${file.basename}: ${e.message}`);
		}
		device.seen[id] = mtime;
		await this.save();
		this.showStatus();
		return true;
	}

	// Deleted, moved and renamed

	private deleted(file: TAbstractFile): void {
		const id = this.personOf(file);
		const note = id && this.data.peopleNotes[id];
		if (id && note) {
			window.clearTimeout(this.timers.get(id));
			this.timers.delete(id);
			this.device.toSend.remove(id);
			note.deleted = true;
			if (note.sent) {
				add(this.device.gone, id);
				this.keepSoon();
				this.askThenDelete();
			}
			return;
		}
		for (const company of Object.values(this.data.companyNotes)) if (company.path === file.path) company.deleted = true;
	}

	private readonly askThenDelete = debounce(() => void this.deleteThere(), AFTER_DELETING, true);

	/** A note put back, or moved by another program: it may be one we know. */
	private readonly lookAgain = debounce(() => void this.findAgain(), AFTER_LEAVING, true);

	private async findAgain(): Promise<void> {
		if (this.data.madeFor === 0) return;
		if (this.syncing) {
			this.lookAgain();
			return;
		}
		await this.notes.find();
		await this.save();
		void this.sendWaiting();
	}

	private async deleteThere(): Promise<void> {
		if (this.question || this.data.madeFor === 0) return; // it looks again once answered
		const { device } = this;
		await this.notes.find(); // one that is back, or was only moved, is not deleted
		const ids: string[] = [];
		for (const id of [...device.gone]) {
			const note = this.data.peopleNotes[id];
			const file = this.notes.person(note);
			// Moved out of the People folder in Obsidian, it is still in the vault: not deleted.
			const isGone = file ? (await this.notes.text(id, file)) === '' : !(note?.path && this.app.vault.getFileByPath(note.path));
			if (!isGone) device.gone.remove(id);
			else {
				ids.push(id);
				if (note && !file) note.deleted = true;
			}
		}
		if (this.closed || this.device !== device) return;
		await this.save();
		if (!ids.length) return;
		let yes = true;
		if (ids.length > ASK_ABOVE) {
			this.question = new DeleteModal(this.app, ids.length);
			yes = await this.question.answer();
			this.question = null;
			if (this.closed || this.device !== device) return; // no answer: Obsidian closed, or the vault changed hands
		}
		for (const id of ids) {
			// Put back while the question was open: it is no longer there.
			if (!device.gone.includes(id)) continue;
			device.gone.remove(id);
			if (yes) add(device.toDelete, id);
			else {
				// 2ofMe keeps it, and this note no longer stands for it: it isn't asked again.
				const note = this.data.peopleNotes[id];
				delete note?.sent;
				delete note?.sentAt;
			}
		}
		await this.save();
		void this.sendWaiting();
		if (device.gone.length) this.askThenDelete();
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
		for (const note of all) if (note.path) note.path = moved(note.path);
		await this.save();
	}

	// The status bar

	private showStatus(): void {
		const note = this.open ? this.data.peopleNotes[this.open] : undefined;
		let words = '';
		if (this.signedOut) words = 'Sign in to 2ofMe again';
		else if (this.open && this.device.toSend.includes(this.open)) words = 'Not sent to 2ofMe yet';
		else if (note?.refused || (this.open && this.unreadable.has(this.open))) words = 'Not sent to 2ofMe';
		else if (this.open && this.timers.has(this.open)) words = ''; // written since, and not sent
		else if (note?.sent && note.sentAt) words = `Sent to 2ofMe ${when(note.sentAt)}`;
		this.status.setText(words);
		this.status.toggleClass('mod-clickable', this.signedOut);
	}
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
		this.contentEl.createEl('p', { text: 'You deleted or emptied them in Obsidian. What 2ofMe learned from them goes too.' });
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
