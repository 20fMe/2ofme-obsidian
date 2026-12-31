import { App } from 'obsidian';

/** Said to 2ofMe, and no answer came: it may have the text, or not. */
export const UNSURE = '?';

/** What the plugin remembers about one note it made. No contact details: this file travels with the vault. */
export interface NoteState {
	/** Empty when the file that was there no longer has this note's id. */
	path: string;
	/** A mark of each value the plugin wrote in the Properties. Another value there is the person's own, and stays. */
	wrote: Record<string, string>;
	/** Deleted in Obsidian, so it isn't made again at the next sync. */
	deleted?: boolean;
	/** Deleted or emptied, and the answer was to keep it in 2ofMe: no device deletes it, until a new text is sent. */
	kept?: boolean;
}

/** The plugin's data.json. It travels with the vault, to every device that has it. */
export interface TwoOfMeData {
	/** The 2ofMe account these notes belong to, by a mark it gives. Two accounts can each have a Dana Ortiz. */
	account: string;
	folder: string;
	people: string;
	companies: string;
	/** The least close someone is to get a note: 5 is Very close, 2 is Acquaintance. */
	strength: number;
	/** The level notes were made for. 0: none made yet, so nothing is written in the vault, and nothing sent. */
	madeFor: number;
	/** Said before the first note is made: from then on the vault is this account's, even if Obsidian closes halfway. */
	begun: boolean;
	peopleNotes: Record<string, NoteState>;
	companyNotes: Record<string, NoteState>;
	/** Files that say they are someone's note while that note is elsewhere: duplicates, which are the person's own. */
	copies: string[];
	/** The list of everyone: where it is, and the People folder it names. Missing: none made yet. */
	contacts?: { path: string; folders: string[] };
}

export const DEFAULT_DATA: TwoOfMeData = {
	account: '',
	folder: '2ofMe',
	people: 'People',
	companies: 'Companies',
	strength: 3,
	madeFor: 0,
	begun: false,
	peopleNotes: {},
	companyNotes: {},
	copies: [],
};

/** What this device knows of one person's text. */
export interface TextState {
	/** The file as it was the last time its text was looked at. */
	seen?: string;
	/** A hash of the text 2ofMe has from here, or UNSURE. Missing: it has none. */
	sent?: string;
	/** When it was sent, in milliseconds. */
	sentAt?: number;
	/** A hash of the text 2ofMe refused. */
	refused?: string;
	/** Refused because the person was not in 2ofMe. */
	unknown?: boolean;
}

/** An emptied note that is moved away is still there. A deleted one is gone. */
export type Gone = 'deleted' | 'emptied';

/**
 * What this device knows and still has to do. It never travels: another device's older copy would lose a delete, do one
 * again, or say 2ofMe has a text it doesn't.
 */
export interface ThisDevice {
	/** The account someone signed in with here. A vault copied from elsewhere asks nothing until someone does. */
	account: string;
	/** Not disconnected here since. Some phones keep one storage of keys for every vault: another one's are not this one's. */
	signedIn: boolean;
	/** Notes were made with that account, whatever older settings say. */
	begun: boolean;
	/** People whose note may say something 2ofMe doesn't have yet. */
	toSend: string[];
	/** People whose note was deleted or emptied here, before it is known how many are. */
	gone: Record<string, Gone>;
	/** Those to delete in 2ofMe. */
	toDelete: Record<string, Gone>;
	texts: Record<string, TextState>;
	/** The name of the storage people's photos are in, on this device. */
	photos: string;
	/** Those of before, until they are really deleted. */
	photosToDelete: string[];
}

const KEPT = '2ofme';

export const photosName = () => `2ofme-photos-${crypto.randomUUID()}`;

export function newDevice(account: string): ThisDevice {
	return { account, signedIn: account !== '', begun: false, toSend: [], gone: {}, toDelete: {}, texts: {}, photos: photosName(), photosToDelete: [] };
}

export function loadDevice(app: App): ThisDevice {
	return { ...newDevice(''), ...(app.loadLocalStorage(KEPT) as ThisDevice | null) };
}

export function saveDevice(app: App, device: ThisDevice): void {
	try {
		app.saveLocalStorage(KEPT, device);
	} catch (e) {
		// The device has no room left. It is still known until Obsidian closes, then notes are looked at again.
		console.error('2ofMe: what is waiting could not be kept', e);
	}
}

export function add(ids: string[], id: string): void {
	if (!ids.includes(id)) ids.push(id);
}

/** Tells one value from another without keeping it: data.json holds no contact details. */
export function mark(value: unknown): string {
	let h = 0x811c9dc5;
	for (const c of JSON.stringify(value) ?? '') h = Math.imul(h ^ (c.codePointAt(0) ?? 0), 0x01000193);
	return (h >>> 0).toString(36);
}
