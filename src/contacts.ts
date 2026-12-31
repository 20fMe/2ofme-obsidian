import { App, normalizePath, parseYaml, stringifyYaml, TFile } from 'obsidian';
import { peopleFolder } from './notes';
import { TwoOfMeData } from './state';

/** The view a base names to be shown our way. It is written in people's files: it never changes. */
export const CONTACTS_VIEW = '2ofme-contacts';

const MADE = '2ofMe';
const shows = (folder: string) => `file.inFolder(${JSON.stringify(folder)})`;

function read(yaml: string): unknown {
	try {
		return parseYaml(yaml) as unknown;
	} catch {
		return null; // half written, or not a list
	}
}

/** One of its views was made here: a list someone makes with our look doesn't say so. */
function ours(words: string): boolean {
	const views = (read(words) as { views?: unknown } | null)?.views;
	return Array.isArray(views) && views.some((v: { type?: unknown; createdBy?: unknown } | null) => v?.type === CONTACTS_VIEW && v.createdBy === MADE);
}

const filtersOf = (words: string) => JSON.stringify((read(words) as { filters?: unknown } | null)?.filters ?? null);
const literally = (words: string) => words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const quoted = (words: string) => `'${words.replace(/'/g, "''")}'`;

/** The same file, with the first filter at its top that shows `folder` changed by `change`. Nothing else changes. */
function atTop(words: string, folder: string, change: (filter: string) => string): string {
	const filter = shows(folder);
	const written = [JSON.stringify(filter), quoted(filter), filter].map(literally).join('|');
	const whole = new RegExp(`(^|[\\s,[:{])(?:${written})(?=\\s*(?:$|[,\\]}]|\\s#))`);
	const lines = words.split('\n');
	let top = false;
	for (const [i, line] of lines.entries()) {
		if (/^[^\s#]/.test(line)) top = line.startsWith('filters:');
		const at = top ? line.search(whole) : -1;
		if (at < 0 || /(^|\s)#/.test(line.slice(0, at + 1))) continue; // or only in a comment
		lines[i] = line.replace(whole, (_all, before: string) => before + change(filter));
		break;
	}
	return lines.join('\n');
}

const names = (words: string, folder: string) => atTop(words, folder, () => '') !== words;

/** The list showing `to` in place of the last of the folders `from` it shows. */
function pointed(words: string, from: string[], to: string): string {
	const old = names(words, to) ? undefined : [...from].reverse().find((folder) => names(words, folder));
	if (old === undefined) return words;
	const next = atTop(words, old, () => quoted(shows(to)));
	// Written in a way we don't know, such as over several lines: better left as it is than changed wrongly.
	const wanted = filtersOf(words).replace(JSON.stringify(shows(old)), () => JSON.stringify(shows(to)));
	return filtersOf(next) === wanted ? next : words;
}

/** Contacts, the list of everyone who has a note: a base, Obsidian's own kind of list, that opens in our view. */
export class Contacts {
	private following: Promise<void> = Promise.resolve();

	constructor(
		private readonly app: App,
		private readonly data: () => TwoOfMeData,
	) {}

	private get file(): TFile | null {
		const { contacts } = this.data();
		return contacts ? this.app.vault.getFileByPath(contacts.path) : null;
	}

	/** Null too when someone put a file of their own in its place. */
	async mine(): Promise<TFile | null> {
		const { file } = this;
		return file && ours(await this.app.vault.read(file)) ? file : null;
	}

	/** Made once. One that was deleted is made again only when `again` is set. */
	async make(again: boolean): Promise<void> {
		const data = this.data();
		if (data.contacts && (!again || (await this.mine()))) return this.follow();
		const people = peopleFolder(data);
		for (let n = 1; ; n++) {
			const path = normalizePath(`${data.folder}/Contacts${n === 1 ? '' : ` ${n}`}.base`);
			const there = this.app.vault.getAbstractFileByPath(path);
			const words = there instanceof TFile ? await this.app.vault.read(there) : '';
			if (this.data() !== data) return;
			// Ours, from before the plugin was uninstalled. One that shows another folder is someone's own.
			const known = ours(words) && names(words, people);
			if (there && !known) continue;
			if (!there) await this.app.vault.create(path, this.words(people));
			data.contacts = { path, folders: [people] };
			return;
		}
	}

	private words(people: string): string {
		return stringifyYaml({
			filters: { and: [shows(people), 'file.ext == "md"'] },
			properties: { 'file.name': { displayName: 'Name' } },
			views: [
				{
					type: CONTACTS_VIEW,
					name: 'Contacts',
					createdBy: MADE,
					order: ['file.name', 'Company', 'Email', 'Last talked'],
					sort: [{ property: 'Last talked', direction: 'DESC' }],
				},
			],
		});
	}

	/**
	 * The People folder has another name, or is elsewhere: the list follows it. The rest of the file is the person's.
	 * Looked at again at each sync: the file and the settings can come from another device in any order.
	 */
	follow(moved = false): Promise<void> {
		const next = this.following.then(() => this.followOnce(moved));
		this.following = next.catch(() => undefined);
		return next;
	}

	private async followOnce(moved: boolean): Promise<void> {
		const data = this.data();
		const { contacts } = data;
		const file = await this.mine();
		if (!contacts || !file || this.data() !== data) return;
		const people = peopleFolder(data);
		// One that is still there may be what the person wants to see.
		const from = contacts.folders.filter((f) => f !== people && (moved || !this.app.vault.getAbstractFileByPath(f)));
		contacts.folders = [...contacts.folders.filter((f) => f !== people && !(moved && this.app.vault.getAbstractFileByPath(f))), people]; // the last is the one of now
		const words = await this.app.vault.read(file);
		if (pointed(words, from, people) === words) return;
		await this.app.vault.process(file, (now) => (ours(now) ? pointed(now, from, people) : now));
	}

	/** A folder made or moved here has the name of one of before: from now on, a filter that names it is the person's own. */
	created(path: string): void {
		const { contacts } = this.data();
		if (contacts && path !== peopleFolder(this.data())) contacts.folders = contacts.folders.filter((f) => f !== path);
	}

	/** The person chose another folder for their notes: a list still beside them goes along. */
	async move(from: string, to: string): Promise<void> {
		const file = await this.mine();
		if (file && file.path === `${from}/${file.name}` && !this.app.vault.getAbstractFileByPath(`${to}/${file.name}`)) {
			await this.app.fileManager.renameFile(file, `${to}/${file.name}`);
		}
		await this.follow(true);
	}
}
