import { App, debounce, Modal, Notice, Platform, Plugin, Setting, TAbstractFile, TFile, TFolder } from 'obsidian';
import { Refused, SignedOut, TryLater, TwoOfMeApi } from './api';
import { Contacts, CONTACTS_VIEW } from './contacts';
import { ContactsView } from './contacts-view';
import { addLogo, LOGO } from './icon';
import { Changed, companiesFolder, ID, inside, Notes, peopleFolder } from './notes';
import { deletePhotos, Photos } from './photos';
import { TwoOfMeSettingTab } from './settings';
import { add, DEFAULT_DATA, loadDevice, newDevice, Gone, NoteState, photosName, saveDevice, TextState, ThisDevice, TwoOfMeData, UNSURE } from './state';

const AFTER_LAST_CHANGE = 2 * 60_000;
/** Obsidian saves what you typed up to two seconds later. */
const AFTER_LEAVING = 3_000;
const EVERY_HOUR = 60 * 60_000;
/**
 * A folder deleted says so piece by piece, and so does a note moved on another device: gone here, then there, then in the
 * settings. Wait for the last one, then count.
 */
const AFTER_DELETING = 60_000;
/** More notes than this deleted at once: ask before deleting them in 2ofMe. */
const ASK_ABOVE = 10;

async function hash(text: string): Promise<string> {
	const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
	return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Tells a file from the same file changed. */
function stamp(file: TFile): string {
	return `${file.stat.mtime}:${file.stat.size}`;
}

export default class TwoOfMePlugin extends Plugin {
	data!: TwoOfMeData;
	api!: TwoOfMeApi;
	notes!: Notes;
	contacts!: Contacts;
	/** Obsidian's own lists, Bases, are on: without them Contacts would open to nothing. */
	lists = false;

	private device!: ThisDevice;
	private photos!: Photos;
	/** The lists open now. */
	private readonly views = new Set<ContactsView>();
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
	/** People whose note's Properties can't be read: its text stays here. */
	private readonly unreadable = new Set<string>();
	private closed = false;

	async onload() {
		addLogo();
		this.data = await this.read();
		this.device = loadDevice(this.app);
		// The plugin was uninstalled, which forgets whose vault it is.
		if ((await this.loadData()) === null) this.device.begun = false;
		this.api = new TwoOfMeApi(
			this.app,
			() => this.data.account || (this.device.begun ? this.device.account : ''),
			() => (this.mine && this.device.signedIn ? this.data.account : ''),
		);
		this.notes = new Notes(
			this.app,
			() => this.data,
			() => this.device,
		);
		this.contacts = new Contacts(this.app, () => this.data);
		this.photos = this.photosHere();
		this.lists = this.registerBasesView(CONTACTS_VIEW, {
			name: '2ofMe contacts',
			icon: LOGO,
			factory: (controller, container) => {
				const view = new ContactsView(controller, container, () => this.photoOf());
				this.views.add(view);
				view.register(() => this.views.delete(view));
				void this.photos.load();
				return view;
			},
		});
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
			if (this.closed) return;
			this.registerEvent(this.app.vault.on('create', (file) => {
					if (file instanceof TFolder) this.contacts.created(file.path);
					if (file instanceof TFile && file.extension === 'md') this.notes.arrived.add(file.path);
					this.lookAgain();
				}));
			this.registerEvent(this.app.vault.on('modify', (file) => this.changed(file)));
			this.registerEvent(this.app.metadataCache.on('changed', (file, content) => this.notes.reread(file, content)));
			this.registerEvent(this.app.vault.on('delete', (file) => this.deleted(file)));
			this.registerEvent(this.app.vault.on('rename', (file, from) => this.renamed(file, from)));
			this.registerEvent(this.app.workspace.on('file-open', (file) => this.opened(file)));
			this.registerInterval(window.setInterval(() => void this.sync(), EVERY_HOUR));
			this.opened(this.app.workspace.getActiveFile());
			void this.reopenLists();
			this.deleteOldPhotos();
			// Obsidian closed before it was known how many were deleted, or before the answer.
			if (Object.keys(this.device.gone).length) this.askThenDelete();
			void this.sync();
		});
	}

	/** Turned off: nothing more is read, sent or saved. What is left to do is kept for when it is on again. */
	private stop(): void {
		this.saveSoon.run();
		this.api.halt();
		this.leave();
		this.keep();
		this.closed = true;
		this.photos.close();
		this.drawSoon.cancel();
		this.askThenDelete.cancel();
		this.lookAgain.cancel();
		this.keepSoon.cancel();
	}

	/** Whatever is on its way was for the settings, or the account, of before: it stops, and changes nothing of these. */
	private leave(): void {
		this.data = structuredClone(this.data); // work under way sees it is no longer the same
		for (const [id, timer] of this.timers) {
			window.clearTimeout(timer);
			add(this.device.toSend, id);
		}
		this.timers.clear();
		if (this.retry !== null) window.clearTimeout(this.retry);
		this.retry = null;
		this.notBefore = 0;
		this.question?.cancel();
		this.unreadable.clear();
	}

	private async read(): Promise<TwoOfMeData> {
		return Object.assign(structuredClone(DEFAULT_DATA), (await this.loadData()) as Partial<TwoOfMeData> | null);
	}

	/** The vault is this account's from now on, on this device. */
	private own(account: string): void {
		this.leave();
		this.data.account = account;
		if (this.device.account !== account) {
			// Those of before are deleted once the sign-in is done: until then, it can still be undone.
			this.device = { ...newDevice(account), photosToDelete: [...this.device.photosToDelete, this.device.photos] };
			this.photosAgain();
		}
		this.device.signedIn = true;
	}

	/** Obsidian Sync brought this file from another device. */
	async onExternalSettingsChange() {
		const data = await this.read();
		if (this.closed) return;
		const before = this.data;
		// What waits here for the account of before stays, until someone signs in with the other one.
		if (data.account !== before.account) {
			this.api.halt();
			this.leave();
		} else for (const path of before.copies) add(data.copies, path); // once known as a duplicate, always one
		this.data = data;
		if (data.account === before.account) this.notes.stillAway(before);
		this.lookAgain(); // an older one can say a note is where it no longer is
		this.open = this.personOf(this.app.workspace.getActiveFile());
		this.settingTab.refresh();
		this.showStatus();
		this.drawSoon();
	}

	async save(): Promise<void> {
		if (this.closed) return;
		this.keep();
		await this.saveData(this.data);
	}

	private keep(): void {
		if (!this.closed) saveDevice(this.app, this.device);
	}

	private readonly keepSoon = debounce(() => this.keep(), 100, false);
	/** A folder renamed, or deleted, says so for each note in it. */
	private readonly saveSoon = debounce(() => void this.save(), 300, true);

	/** How many people's notes aren't in 2ofMe as they are here. */
	get waiting(): number {
		const { toSend, gone, toDelete } = this.device;
		return this.mine ? new Set([...toSend, ...Object.keys(gone), ...Object.keys(toDelete)]).size : 0;
	}

	/** Someone signed in on this device with the account the vault belongs to. */
	private get mine(): boolean {
		return this.data.account !== '' && this.device.account === this.data.account;
	}

	private text(id: string, device = this.device): TextState {
		return (device.texts[id] ??= {});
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
			await this.api.finishSignIn(params, async (account, still) => {
				const before = { account: this.data.account, device: this.device, signedIn: this.device.signedIn };
				this.own(account);
				const { data } = this;
				try {
					await this.saveData(data);
					if (this.data !== data || !still()) throw new Refused(400, 'Press Connect again.');
				} catch (e) {
					// Not theirs, and what waited for the account of before still waits.
					const other = this.device !== before.device;
					this.device = before.device;
					this.device.signedIn = before.signedIn;
					if (other) this.photosAgain();
					if (this.data === data) data.account = before.account;
					await this.save().catch(() => undefined);
					throw e;
				}
				this.keep();
				this.deleteOldPhotos();
			});
			this.toldSignedOut = false;
			new Notice('Connected to 2ofMe.');
			void this.sync();
		} catch (e) {
			new Notice(e instanceof TryLater ? "2ofMe can't be reached. Press Connect again." : (e as Error).message);
		}
		this.settingTab.refresh();
		this.showStatus();
	}

	async disconnect(): Promise<void> {
		const ending = this.api.disconnect(); // the keys are gone from here at once
		this.forgetPhotos();
		this.leave();
		// No note was made yet: any account can connect.
		this.device.signedIn = false;
		if (!this.data.begun && !this.device.begun) {
			this.data.madeFor = 0;
			this.data.account = '';
			this.device = { ...newDevice(''), photosToDelete: this.device.photosToDelete };
		}
		this.photosAgain();
		await this.save();
		await ending;
		this.settingTab.refresh();
		this.showStatus();
	}

	// From 2ofMe to Obsidian

	/** Makes the notes for the level picked, the ones deleted before included. */
	async makeNotes(): Promise<void> {
		this.data.madeFor = this.data.strength;
		await this.save();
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
		for (const text of Object.values(this.device.texts)) {
			if (text.seen) text.seen = ''; // every note is looked at again
			if (text.unknown) delete text.refused; // they may be in 2ofMe again
		}
		let error = await this.sync(again);
		await this.sendWaiting();
		this.settingTab.refresh();
		error ??= this.notSent();
		if (!error && this.waiting) error = 'Some of your notes haven’t gone to 2ofMe yet. It tries again by itself.';
		notice.hide();
		new Notice(error ?? 'Your notes are up to date.');
	}

	/** The notes 2ofMe said no to, and those that can't be read. */
	private notSent(): string | null {
		const names: string[] = [];
		for (const id in this.data.peopleNotes) {
			const file = this.notes.person(this.data.peopleNotes[id]);
			if (file && (this.device.texts[id]?.refused || this.unreadable.has(id))) names.push(file.basename);
		}
		return names.length ? `Not sent to 2ofMe: ${some(names)}.` : null;
	}

	/** One at a time. Gives what went wrong, in words, or null. */
	async sync(again = false): Promise<string | null> {
		if (this.syncing) {
			const { account } = this.data;
			const error = await this.syncing;
			return again && this.data.account === account ? this.sync(true) : error;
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
		const { data, device } = this;
		try {
			await this.notes.find();
			const [people, companies] = await Promise.all([this.api.people(data.madeFor), this.api.companies(data.madeFor)]);
			if (this.data !== data) throw new Changed();
			if (!data.begun && people.length + companies.length) {
				data.begun = device.begun = true;
				await this.save();
				if (this.data !== data) throw new Changed();
			}
			const failed = await this.notes.write(people, companies, again);
			if (this.data !== data) throw new Changed();
			if (this.lists && data.begun) await this.contacts.make(again).catch((e: unknown) => console.error('2ofMe: the list was not made', e));
			if (this.data !== data) throw new Changed();
			// After the notes, and nothing waits for them.
			const listed = this.lists && (await this.contacts.mine().catch(() => null));
			if (this.data !== data) throw new Changed();
			void this.photos.update(listed ? people : [], (id) => this.api.photo(id), () => this.data.account === data.account && this.mine);
			for (const p of people) {
				const text = device.texts[p.person];
				if (!text?.unknown) continue;
				delete text.unknown; // they are in 2ofMe again
				delete text.refused;
				add(device.toSend, p.person);
			}
			// What was written while Obsidian was closed, or came from another device.
			for (const [id, note] of Object.entries(data.peopleNotes)) {
				const file = this.notes.person(note);
				if (file && stamp(file) !== device.texts[id]?.seen && !this.timers.has(id)) add(device.toSend, id);
			}
			if (Object.keys(device.gone).length) this.askThenDelete();
			device.begun ||= data.begun;
			await this.save();
			if (this.data !== data) return null; // those names are not for these settings
			return failed.length ? `Couldn't update ${some(failed)}. Check the Properties at the top.` : null;
		} catch (e) {
			if (this.closed) return null;
			// The settings changed on another device meanwhile: once more, with the new ones.
			if (e instanceof Changed) return this.ready ? this.syncOnce(again && this.data.account === data.account) : null;
			await this.save().catch((no: unknown) => console.error('2ofMe: the settings were not saved', no));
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
		if (!this.mine || !(file instanceof TFile) || !inside(file.path, peopleFolder(this.data))) return null;
		const notes = this.data.peopleNotes;
		for (const id in notes) if (notes[id]?.path === file.path) return id;
		return null;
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

	/** Still the same account, on, and signed in. */
	private on(device: ThisDevice): boolean {
		return this.ready && this.device === device;
	}

	private async sendAll(): Promise<void> {
		const { device } = this;
		const failed = new Set<string>();
		// Emptied notes are found first and counted together: 2ofMe asking to wait in between would split them.
		for (const id of [...device.toSend]) {
			if (!this.on(device)) return;
			try {
				if (!(await this.look(id, device))) device.toSend.remove(id);
			} catch {
				// It is tried again below, and says so there.
			}
		}
		try {
			// Read again at each step: a note can be deleted, or written, while another is on its way.
			while (this.on(device)) {
				const gone = Object.keys(device.toDelete).find((id) => !failed.has(id));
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
			if (this.closed || !this.mine || this.device !== device) return; // that answer was for another account
			if (e instanceof SignedOut) this.tellSignedOut();
			else if (e instanceof TryLater) {
				if (e.asked) this.notBefore = Date.now() + e.seconds * 1000;
				if (this.retry !== null) window.clearTimeout(this.retry);
				this.retry = window.setTimeout(() => void this.sendWaiting(), e.seconds * 1000);
			}
		}
		this.keep();
	}

	/** Whether it is gone from the People folder, and from the vault. */
	private async isGone(id: string, how: Gone, everyone: Set<string>): Promise<boolean> {
		const note = this.data.peopleNotes[id];
		if (note?.kept) return false;
		const file = this.notes.person(note);
		if (file) return (await this.notes.text(id, file)) === '';
		// Another device moved it out of the folder, and it is not here yet.
		if (note?.path && !inside(note.path, peopleFolder(this.data))) return false;
		return how === 'deleted' && !everyone.has(id);
	}

	private async deleteOne(id: string, device: ThisDevice): Promise<void> {
		const { data } = this;
		const how = device.toDelete[id];
		const gone = how && (await this.isGone(id, how, this.notes.everyone()));
		if (this.data !== data || !this.on(device) || device.toDelete[id] !== how) return; // looked at again, as it is now
		if (!gone) {
			delete device.toDelete[id]; // put back, written again or moved, since
			add(device.toSend, id);
			return;
		}
		const text = this.text(id, device);
		text.sent = UNSURE;
		this.keep();
		await this.api.deleteNote(id);
		delete device.toDelete[id];
		delete text.sent;
		delete text.sentAt;
		add(device.toSend, id); // put back while this was on its way
		this.keep();
	}

	/** The text to send, or null: 2ofMe has it, it was emptied, or it isn't for 2ofMe. */
	private async look(id: string, device: ThisDevice): Promise<{ file: TFile; text: string; now: string; seen: string } | null> {
		const { data } = this;
		const file = this.notes.person(data.peopleNotes[id]);
		if (!file) return null;
		const seen = stamp(file);
		const text = await this.notes.text(id, file);
		const now = text ? await hash(text) : undefined;
		if (this.data !== data || !this.on(device)) throw new Changed();
		if (text === null) {
			if (this.notes.person(data.peopleNotes[id])) this.unreadable.add(id);
			return null;
		}
		this.unreadable.delete(id);
		const known = this.text(id, device);
		if (text && now && now !== known.sent && now !== known.refused) return { file, text, now, seen };
		known.seen = seen;
		if (now === known.sent) delete known.refused;
		else if (!now) {
			// Emptied: it goes as a deleted one does, counted with the others.
			delete known.refused;
			device.gone[id] ??= 'emptied';
			this.askThenDelete();
		}
		return null;
	}

	/** False when there is nothing to send. */
	private async sendOne(id: string, device: ThisDevice): Promise<boolean> {
		let found;
		try {
			found = await this.look(id, device);
		} catch (e) {
			if (e instanceof Changed) return true; // looked at again, with the settings that came
			throw e;
		}
		if (!found) return false;
		const { file, text, now, seen } = found;
		const known = this.text(id, device);
		const before = known.sent;
		const wasKept = this.data.peopleNotes[id]?.kept;
		known.sent = UNSURE; // until 2ofMe says it has it
		this.keep();
		try {
			await this.api.saveNote(id, text);
			known.sent = now;
			known.sentAt = Date.now();
			delete known.refused;
			delete known.unknown;
			const note = this.data.peopleNotes[id];
			if (wasKept && note?.kept && this.on(device)) {
				delete note.kept; // 2ofMe has this text now
				this.saveSoon();
			}
		} catch (e) {
			if (!(e instanceof Refused)) throw e;
			if (before) known.sent = before;
			else delete known.sent;
			known.refused = now;
			if (e.status === 404) known.unknown = true;
			if (this.on(device)) new Notice(`${file.basename}: ${e.message}`);
		}
		known.seen = seen;
		this.keep();
		this.showStatus();
		return true;
	}

	// Deleted, moved and renamed

	private deleted(file: TAbstractFile): void {
		if (this.mine) this.data.copies.remove(file.path); // another note can take that name
		const id = this.personOf(file);
		const note = id && this.data.peopleNotes[id];
		if (id && note) {
			window.clearTimeout(this.timers.get(id));
			this.timers.delete(id);
			this.device.toSend.remove(id);
			const text = this.device.texts[id];
			// Not looked at here as it was: another device may have sent it.
			if (!note.deleted && (text?.sent || !(file instanceof TFile) || text?.seen !== stamp(file))) {
				delete this.device.toDelete[id];
				this.device.gone[id] = 'deleted';
				this.askThenDelete();
			}
			note.deleted = true;
			this.keepSoon();
			this.saveSoon();
			return;
		}
		if (!this.mine) return;
		const { companyNotes } = this.data;
		for (const company in companyNotes) if (companyNotes[company]?.path === file.path) companyNotes[company].deleted = true;
	}

	private readonly askThenDelete = debounce(() => void this.deleteThere(), AFTER_DELETING, true);

	/** A note put back, or moved by another program: it may be one we know. */
	private readonly lookAgain = debounce(() => void this.findAgain(), AFTER_LEAVING, true);

	private async findAgain(): Promise<void> {
		if (this.data.madeFor === 0 || !this.mine) return;
		if (this.syncing) {
			this.lookAgain();
			return;
		}
		try {
			await this.notes.find();
			await this.save();
		} catch (e) {
			console.error('2ofMe: the notes could not be looked at', e);
		}
		void this.sendWaiting();
	}

	private async deleteThere(): Promise<void> {
		if (this.question || this.data.madeFor === 0 || !this.mine) return; // it looks again once answered
		const { data, device } = this;
		const ids: string[] = [];
		try {
			await this.notes.find(); // one that is back, or was only moved, is not deleted
			if (this.notes.reading) {
				this.askThenDelete();
				return;
			}
			const everyone = this.notes.everyone();
			for (const [id, how] of Object.entries(device.gone)) {
				const gone = await this.isGone(id, how, everyone).catch(() => null); // can't be read: the next sync looks again
				if (this.data !== data || this.closed) break;
				if (gone) ids.push(id);
				else if (gone === false) delete device.gone[id];
			}
			// Notes still being written in wait for their own time, unless they were emptied with many others.
			const open: string[] = [];
			for (const id of this.timers.keys()) {
				if (this.data !== data || !this.on(device)) break;
				if (device.texts[id]?.sent && (await this.isGone(id, 'emptied', new Set()).catch(() => false))) open.push(id);
			}
			if (new Set([...ids, ...open]).size > ASK_ABOVE) {
				for (const id of open) {
					device.gone[id] ??= 'emptied';
					add(ids, id);
				}
			}
		} catch (e) {
			console.error('2ofMe: the deleted notes could not be looked at', e);
			return;
		}
		if (this.closed || !this.mine || this.device !== device) return;
		if (this.data !== data) {
			this.askThenDelete(); // other settings came: once more, with those
			return;
		}
		this.keepSoon();
		this.saveSoon();
		if (!ids.length) return;
		let yes = true;
		if (ids.length > ASK_ABOVE) {
			this.question = new DeleteModal(this.app, ids.length);
			const answer = await this.question.answer();
			this.question = null;
			if (answer === null) return; // Obsidian closed, or the vault changed hands: it asks again
			yes = answer;
		}
		for (const id of ids) {
			const how = device.gone[id];
			// Put back while the question was open: it is no longer there.
			if (!how) continue;
			delete device.gone[id];
			if (yes) device.toDelete[id] = how;
			else {
				// 2ofMe keeps it, and this note no longer stands for it: it isn't asked again.
				const text = this.text(id, device);
				text.seen ??= '';
				delete text.sent;
				delete text.sentAt;
				const note = this.data.peopleNotes[id];
				if (note) note.kept = true;
			}
		}
		await this.save();
		void this.sendWaiting();
		if (Object.keys(device.gone).length) this.askThenDelete();
	}

	private renamed(file: TAbstractFile, from: string): void {
		const before = [peopleFolder(this.data), this.data.contacts?.path].join();
		const moved = (path: string) => (path === from ? file.path : inside(path, from) ? file.path + path.slice(from.length) : path);
		if (file instanceof TFolder) {
			// The folder renamed in Obsidian: the settings follow.
			const people = moved(peopleFolder(this.data)).split('/');
			const companies = moved(companiesFolder(this.data)).split('/');
			const [p, c] = [people.pop(), companies.pop()];
			if (p && c && people.length && people.join('/') === companies.join('/')) {
				Object.assign(this.data, { folder: people.join('/'), people: p, companies: c });
			}
			this.contacts.created(file.path);
		}
		const all: NoteState[] = [...Object.values(this.data.peopleNotes), ...Object.values(this.data.companyNotes)];
		for (const note of all) if (note.path) note.path = moved(note.path);
		this.data.copies = this.data.copies.map(moved);
		if (this.data.contacts) this.data.contacts.path = moved(this.data.contacts.path);
		// Once for a folder and once for the list itself, not for each note in it.
		if (file.path === this.data.contacts?.path || before !== [peopleFolder(this.data), this.data.contacts?.path].join()) {
			void this.contacts.follow().catch((e: unknown) => console.error('2ofMe: the list did not follow its folder', e));
		}
		this.saveSoon();
	}

	// The list of everyone

	private photosHere(): Photos {
		return new Photos(this.device.photos, () => this.drawSoon());
	}

	/** A list left open while the plugin was updated is still the one of before: it is opened again, in its place. */
	private async reopenLists(): Promise<void> {
		for (const leaf of this.app.workspace.getLeavesOfType('bases')) {
			const list = leaf.view.containerEl.querySelector('.twoofme-contacts');
			if (!list || [...this.views].some((view) => view.shows(list))) continue;
			const state = leaf.getViewState();
			await leaf.setViewState({ type: 'empty' });
			await leaf.setViewState(state);
		}
	}

	/** They are gone from the lists at once, and from the device as soon as it allows it. */
	private forgetPhotos(): void {
		add(this.device.photosToDelete, this.device.photos);
		this.device.photos = photosName();
		this.photosAgain();
		this.deleteOldPhotos();
	}

	/** Tried again each time Obsidian opens. */
	private deleteOldPhotos(): void {
		for (const name of [...this.device.photosToDelete]) {
			deletePhotos(name).then(
				() => {
					this.device.photosToDelete = this.device.photosToDelete.filter((n) => n !== name);
					this.keep();
				},
				(e: unknown) => console.error('2ofMe: photos were not deleted yet', e),
			);
		}
	}

	/** Those of before are no longer shown: this device's, or this account's, from now on. */
	private photosAgain(): void {
		this.photos.close();
		this.photos = this.photosHere();
		if (this.views.size) void this.photos.load();
		this.drawSoon();
	}

	/** The photo of the person whose note is at a path, when that note still says so. */
	private photoOf(): (path: string) => string | undefined {
		const people = new Map<string, string>();
		if (this.mine) for (const [id, note] of Object.entries(this.data.peopleNotes)) people.set(note.path, id);
		return (path) => {
			const id = people.get(path);
			const file = this.app.vault.getFileByPath(path);
			const says: unknown = file && this.app.metadataCache.getFileCache(file)?.frontmatter?.[ID];
			return id !== undefined && says === id ? this.photos.url(id) : undefined;
		};
	}

	/** Photos come one by one: they are shown once for many. */
	private readonly drawSoon = debounce(() => {
		for (const view of this.views) view.faces();
	}, 300, false);

	// The status bar

	private showStatus(): void {
		const text = this.open ? this.device.texts[this.open] : undefined;
		let words = '';
		if (this.signedOut) words = 'Sign in to 2ofMe again';
		else if (this.open && this.device.toSend.includes(this.open)) words = 'Not sent to 2ofMe yet';
		else if (text?.refused || (this.open && this.unreadable.has(this.open))) words = 'Not sent to 2ofMe';
		else if (this.open && this.timers.has(this.open)) words = ''; // written since, and not sent
		else if (text?.sent && text.sentAt) words = `Sent to 2ofMe ${when(text.sentAt)}`;
		this.status.setText(words);
		this.status.toggleClass('mod-clickable', this.signedOut);
	}
}

/** Three names, and how many more. */
function some(names: string[]): string {
	return names.slice(0, 3).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '');
}

function when(time: number): string {
	const at = new Date(time);
	return at.toDateString() === new Date().toDateString()
		? `at ${at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
		: `on ${at.toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
}

class DeleteModal extends Modal {
	private yes: boolean | null = false;

	constructor(
		app: App,
		private readonly count: number,
	) {
		super(app);
	}

	/** Closed without an answer. */
	cancel(): void {
		this.yes = null;
		this.close();
	}

	/** Null: no answer. */
	answer(): Promise<boolean | null> {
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
					.setDestructive()
					.onClick(() => {
						this.yes = true;
						this.close();
					}),
			);
	}
}
