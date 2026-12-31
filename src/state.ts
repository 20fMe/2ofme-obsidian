/** What the plugin remembers about one note it made. No contact details: this file travels with the vault. */
export interface NoteState {
	path: string;
	/** The Properties the plugin wrote, so it takes back only its own when 2ofMe no longer has a value. */
	wrote: string[];
	/** A hash of the text 2ofMe has. Missing: it has none. */
	sent?: string;
	/** When it was sent, in milliseconds. */
	sentAt?: number;
	/** A hash of the text 2ofMe refused, because the person is no longer there. */
	refused?: string;
	/** Deleted in Obsidian, so it isn't made again at the next sync. */
	deleted?: boolean;
}

export interface TwoOfMeData {
	server: string;
	/** The 2ofMe account these notes belong to, by a mark it gives. Two accounts can each have a Dana Ortiz. */
	account: string;
	folder: string;
	people: string;
	companies: string;
	/** The least close someone is to get a note: 5 is Very close, 2 is Acquaintance. */
	strength: number;
	/** The level notes were made for. 0: none made yet, so nothing is written in the vault. */
	madeFor: number;
	lastSync: number;
	/** People whose note was deleted here and is still to be deleted in 2ofMe. */
	toDelete: string[];
	peopleNotes: Record<string, NoteState>;
	companyNotes: Record<string, NoteState>;
}

export const DEFAULT_DATA: TwoOfMeData = {
	server: 'https://app.get2ofme.com',
	account: '',
	folder: '2ofMe',
	people: 'People',
	companies: 'Companies',
	strength: 3,
	madeFor: 0,
	lastSync: 0,
	toDelete: [],
	peopleNotes: {},
	companyNotes: {},
};
