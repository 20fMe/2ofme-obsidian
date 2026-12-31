import { App } from 'obsidian';

/** Said to 2ofMe, and no answer came: it may have the text, or not. */
export const UNSURE = '?';

/** What the plugin remembers about one note it made. No contact details: this file travels with the vault. */
export interface NoteState {
	/** Empty when the file that was there no longer has this note's id. */
	path: string;
	/** A mark of each value the plugin wrote in the Properties. Another value there is the person's own, and stays. */
	wrote: Record<string, string>;
	/** A hash of the text 2ofMe has, or UNSURE. Missing: it has none. */
	sent?: string;
	/** When it was sent, in milliseconds. */
	sentAt?: number;
	/** A hash of the text 2ofMe refused. */
	refused?: string;
	/** Refused because the person was not in 2ofMe. */
	unknown?: boolean;
	/** Deleted in Obsidian, so it isn't made again at the next sync. */
	deleted?: boolean;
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
	peopleNotes: Record<string, NoteState>;
	companyNotes: Record<string, NoteState>;
}

export const DEFAULT_DATA: TwoOfMeData = {
	account: '',
	folder: '2ofMe',
	people: 'People',
	companies: 'Companies',
	strength: 3,
	madeFor: 0,
	peopleNotes: {},
	companyNotes: {},
};

/** What this device still has to do. It never travels: another device's older copy would lose it, or do it again. */
export interface ThisDevice {
	account: string;
	/** People whose note may say something 2ofMe doesn't have yet. */
	toSend: string[];
	/** People whose note was deleted or emptied here, before it is known how many are. */
	gone: string[];
	/** Those to delete in 2ofMe. */
	toDelete: string[];
	/** When each person's note was last changed, as of the last time its text was looked at. */
	seen: Record<string, number>;
}

const KEPT = '2ofme';

export function newDevice(account: string): ThisDevice {
	return { account, toSend: [], gone: [], toDelete: [], seen: {} };
}

/** What was left to do here, unless it was for another account. */
export function loadDevice(app: App, account: string): ThisDevice {
	const kept = app.loadLocalStorage(KEPT) as ThisDevice | null;
	return kept?.account === account ? { ...newDevice(account), ...kept } : newDevice(account);
}

export function saveDevice(app: App, device: ThisDevice): void {
	app.saveLocalStorage(KEPT, device);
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
