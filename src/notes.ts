import { App, getFrontMatterInfo, normalizePath, parseYaml, stringifyYaml, TFile, TFolder } from 'obsidian';
import { Company, Person } from './api';
import { add, mark, NoteState, ThisDevice, TwoOfMeData } from './state';

/** The Property that says whose note this is. */
export const ID = '2ofMe ID';
/** What a Property says, and for a link to the plugin's own notes, whose: a renamed note is still the same link. */
interface Wanted {
	value: string | string[] | null;
	means?: string[];
}
type Properties = Record<string, Wanted>;

/** The settings changed while a sync was running: what it read may be for other notes. */
export class Changed extends Error {}

export function peopleFolder(data: TwoOfMeData): string {
	return normalizePath(`${data.folder}/${data.people}`);
}

export function companiesFolder(data: TwoOfMeData): string {
	return normalizePath(`${data.folder}/${data.companies}`);
}

export function inside(path: string, folder: string): boolean {
	return folder === '/' || path.startsWith(`${folder}/`);
}

/** A name Obsidian and every computer accept as a file name, and that a link can point to. */
function fileName(name: string): string {
	const safe = name
		.replace(/[\\/:*?"<>|#^[\]]/g, ' ')
		.replace(/\s+/g, ' ')
		.replace(/^[. ]+|[. ]+$/g, '')
		.slice(0, 120);
	return safe || 'No name';
}

function same(a: unknown, b: unknown): boolean {
	return JSON.stringify(a) === JSON.stringify(b);
}

/** Whose note the text says it is: '' for nobody's, null when its Properties can't be read. */
function idIn(content: string): string | null {
	const info = getFrontMatterInfo(content);
	if (!info.exists) return '';
	try {
		const id = (parseYaml(info.frontmatter) as Record<string, unknown> | null)?.[ID];
		return typeof id === 'string' ? id : '';
	} catch {
		return null;
	}
}

/** The notes the plugin makes in the vault: found by their id, wherever they were moved or renamed in its two folders. */
export class Notes {
	constructor(
		private readonly app: App,
		private readonly data: () => TwoOfMeData,
		private readonly device: () => ThisDevice,
	) {}

	private at(note: NoteState | undefined, folder: string): TFile | null {
		return note?.path && inside(note.path, folder) ? this.app.vault.getFileByPath(note.path) : null;
	}

	/** Where a person's note is. One moved out of the People folder is no longer the plugin's. */
	person(note: NoteState | undefined): TFile | null {
		return this.at(note, peopleFolder(this.data()));
	}

	private company(note: NoteState | undefined): TFile | null {
		return this.at(note, companiesFolder(this.data()));
	}

	/** What is written in a person's note under its Properties. Null when the file doesn't say it is theirs. */
	async text(id: string, file: TFile): Promise<string | null> {
		const data = this.data();
		const content = await this.app.vault.read(file);
		const says = idIn(content);
		// Its id was taken out, or another file took its place: it is the person's own now.
		if (says !== null && says !== id && this.data() === data && data.peopleNotes[id]?.path === file.path) data.peopleNotes[id].path = '';
		if (says !== id) return null;
		return content.slice(getFrontMatterInfo(content).contentStart).replace(/^(?:[ \t]*\r?\n)+|\s+$/g, '');
	}

	/** Whose note a file says it is: '' for nobody's, null when it can't be told. */
	private async idOf(file: TFile): Promise<string | null> {
		const cached = this.app.metadataCache.getFileCache(file)?.frontmatter;
		if (cached) return typeof cached[ID] === 'string' ? cached[ID] : '';
		// Obsidian hasn't read this note yet, or can't. Missing it here would make a second one.
		try {
			return idIn(await this.app.vault.cachedRead(file));
		} catch {
			return null; // such as a file still in iCloud
		}
	}

	/** Everyone a note in the vault says it is about, wherever it is: a note moved away is not a deleted one. */
	everyone(): Set<string> {
		const { copies } = this.data();
		const ids = new Set<string>();
		for (const file of this.app.vault.getMarkdownFiles()) {
			const id: unknown = this.app.metadataCache.getFileCache(file)?.frontmatter?.[ID];
			if (typeof id === 'string' && !copies.includes(file.path)) ids.add(id);
		}
		return ids;
	}

	/** Older settings can say a note is where its id was taken out, here, since. */
	stillAway(before: TwoOfMeData): void {
		const { peopleNotes } = this.data();
		for (const [id, note] of Object.entries(peopleNotes)) {
			const file = before.peopleNotes[id]?.path === '' && this.app.vault.getFileByPath(note.path);
			const read = file && this.app.metadataCache.getFileCache(file);
			if (read && read.frontmatter?.[ID] !== id) note.path = '';
		}
	}

	/** Files that came since Obsidian opened, until it has read them. */
	readonly arrived = new Set<string>();

	/** Obsidian is still reading some of them: who they are about can't be told yet. */
	get reading(): boolean {
		for (const path of this.arrived) {
			const file = this.app.vault.getFileByPath(path);
			if (!file || this.app.metadataCache.getFileCache(file)) this.arrived.delete(path);
		}
		return this.arrived.size > 0;
	}

	/** Obsidian read a note again. Its id was taken out, or another file took its place: it is the person's own now. */
	reread(file: TFile, content: string): void {
		const says = idIn(content);
		if (says === null) return;
		const data = this.data();
		for (const notes of [data.peopleNotes, data.companyNotes]) {
			for (const id in notes) if (notes[id]?.path === file.path && says !== id) notes[id].path = '';
		}
	}

	/** Finds the plugin's notes again: moved while Obsidian was closed, put back, or made on another device. */
	async find(): Promise<void> {
		const data = this.data();
		const device = this.device();
		const kinds: [string, Record<string, NoteState>][] = [
			[peopleFolder(data), data.peopleNotes],
			[companiesFolder(data), data.companyNotes],
		];
		for (const [folder, notes] of kinds) {
			for (const [id, note] of Object.entries(notes)) {
				const file = this.at(note, folder);
				const says = file && (await this.idOf(file));
				if (this.data() !== data) return; // other settings came: the next look uses them
				if (says !== null && says !== id) note.path = '';
			}
		}
		for (const file of this.app.vault.getMarkdownFiles()) {
			const kind = kinds.find(([folder]) => inside(file.path, folder));
			if (!kind) continue;
			const [folder, notes] = kind;
			const id = await this.idOf(file);
			if (this.data() !== data) return;
			if (!id) continue;
			const known = notes[id];
			if (known?.path === file.path && !known.deleted) continue;
			if (known && known.path !== file.path && this.at(known, folder)) {
				add(data.copies, file.path); // a duplicate, and it stays one when the note goes
				continue;
			}
			if (data.copies.includes(file.path)) continue;
			if (known) {
				known.path = file.path;
				delete known.deleted;
			} else notes[id] = { path: file.path, wrote: {} };
			if (notes === data.peopleNotes) {
				delete device.gone[id];
				delete device.toDelete[id];
				add(device.toSend, id);
			}
		}
	}

	private async folder(path: string): Promise<void> {
		let partial = '';
		for (const part of path.split('/')) {
			partial = partial ? `${partial}/${part}` : part;
			if (!this.app.vault.getAbstractFileByPath(partial)) await this.app.vault.createFolder(partial);
		}
	}

	private link(file: TFile | null, from: string, name: string): string {
		if (!file) return name;
		const target = this.app.metadataCache.fileToLinktext(file, from, true);
		return target === file.basename ? `[[${target}]]` : `[[${target}|${file.basename}]]`;
	}

	/**
	 * Makes the notes that are missing, then brings the plugin's own Properties up to date in each.
	 * A note deleted here, or missing for a reason we can't see, is made again only when `again` is set.
	 * Gives the names of those it couldn't: one note that can't be read or made stops none of the others.
	 */
	async write(people: Person[], companies: Company[], again: boolean): Promise<string[]> {
		const data = this.data();
		const failed: string[] = [];
		const each = async (name: string, work: () => Promise<void>) => {
			if (this.data() !== data) throw new Changed();
			try {
				await work();
			} catch {
				if (this.data() !== data) throw new Changed();
				failed.push(name); // such as Properties that aren't valid YAML: they are left as they are
			}
		};

		// Mac and Windows treat "Dana" and "dana" as one file.
		const taken = new Map<string, Set<string>>();
		const freePath = (folder: string, name: string) => {
			let names = taken.get(folder);
			if (!names) {
				names = new Set(this.app.vault.getFolderByPath(folder)?.children.map((child) => child.name.toLowerCase()));
				taken.set(folder, names);
			}
			const base = fileName(name);
			let free = `${base}.md`;
			for (let n = 2; names.has(free.toLowerCase()); n++) free = `${base} ${n}.md`;
			names.add(free.toLowerCase());
			return normalizePath(`${folder}/${free}`);
		};
		const make = async (id: string, name: string, folder: string, notes: Record<string, NoteState>) => {
			const known = notes[id];
			if (known && (!again || this.app.vault.getFileByPath(known.path))) return;
			await this.folder(folder);
			if (this.data() !== data) return;
			const path = freePath(folder, name);
			await this.app.vault.create(path, `---\n${stringifyYaml({ [ID]: id })}---\n`);
			notes[id] = { path, wrote: {} };
		};
		for (const c of companies) await each(c.name, () => make(c.company, c.name, companiesFolder(data), data.companyNotes));
		for (const p of people) await each(p.name, () => make(p.person, p.name, peopleFolder(data), data.peopleNotes));

		const whose = new Map<string, string>();
		for (const notes of [data.peopleNotes, data.companyNotes]) for (const [id, note] of Object.entries(notes)) if (note.path) whose.set(note.path, id);

		const team = new Map<string, Person[]>();
		for (const p of people) {
			if (p.companyId) {
				const members = team.get(p.companyId);
				if (members) members.push(p);
				else team.set(p.companyId, [p]);
			}
			const note = data.peopleNotes[p.person];
			const file = this.person(note);
			if (!note || !file) continue;
			const company = p.companyId ? this.company(data.companyNotes[p.companyId]) : null;
			await each(file.basename, () =>
				this.fill(p.person, file, note, {
					Job: { value: p.role },
					Company: {
						value: p.company && this.link(company, file.path, p.company),
						means: [(company && p.companyId) ?? p.company ?? ''],
					},
					Email: { value: p.emails[0] ?? null },
					Phone: { value: p.phones[0] ?? null },
					LinkedIn: { value: p.linkedin },
					'Last talked': { value: p.lastTalked },
				}, whose),
			);
		}
		for (const c of companies) {
			const note = data.companyNotes[c.company];
			const file = this.company(note);
			if (!note || !file) continue;
			const members = (team.get(c.company) ?? []).map((p) => ({ p, file: this.person(data.peopleNotes[p.person]) }));
			await each(file.basename, () =>
				this.fill(c.company, file, note, {
					Website: { value: c.website },
					Industry: { value: c.industry },
					Size: { value: c.size },
					People: {
						value: members.length ? members.map((m) => this.link(m.file, file.path, m.p.name)) : null,
						means: members.map((m) => (m.file ? m.p.person : m.p.name)),
					},
				}, whose),
			);
		}
		return failed;
	}

	/** Whose notes a Property's links are, by id. A name that leads to none of the plugin's notes stays a name. */
	private means(value: unknown, from: string, whose: Map<string, string>): string[] {
		return (Array.isArray(value) ? value : [value]).map((one) => {
			const target = /^\[\[([^\]|]+)/.exec(String(one))?.[1];
			const file = target && this.app.metadataCache.getFirstLinkpathDest(target, from);
			return (file && whose.get(file.path)) || String(one);
		});
	}

	/** Writes only what changed, and only where nothing is, or what the plugin itself wrote still is. */
	private async fill(id: string, file: TFile, note: NoteState, wanted: Properties, whose: Map<string, string>): Promise<void> {
		const data = this.data();
		// A link is still the plugin's when it leads to the same note, or when a rename left it as it was written.
		const wrote = (key: string, value: unknown) =>
			(note.wrote[key]?.split(' ') ?? []).some((m) => m === mark(value) || (wanted[key]?.means && m === mark(this.means(value, file.path, whose))));
		const ours = (has: Record<string, unknown>, key: string) =>
			has[key] === undefined || has[key] === null || has[key] === '' || wrote(key, has[key]);
		// A link with other words on it still leads to the same note.
		const says = (value: unknown, { value: now, means }: Wanted) => same(value, now) || (means && same(this.means(value, file.path, whose), means));
		const changes = (has: Record<string, unknown>, key: string) =>
			ours(has, key) && (wanted[key]?.value ? !says(has[key], wanted[key]) : key in has && key in note.wrote);
		const keys = Object.keys(wanted);
		const isNew = Object.keys(note.wrote).length === 0;
		const cached = this.app.metadataCache.getFileCache(file)?.frontmatter;
		if (cached && cached[ID] !== id) return;
		let now = cached ?? {};
		const written = new Set<string>();
		if (!cached || keys.some((key) => changes(now, key))) {
			await this.app.fileManager.processFrontMatter(file, (has: Record<string, unknown>) => {
				if (has[ID] !== id || this.data() !== data) throw new Error('Not this note');
				for (const key of keys) {
					if (!changes(has, key)) continue;
					if (wanted[key]?.value) has[key] = wanted[key].value;
					else delete has[key];
					written.add(key);
				}
				// The id reads as the last line, under what a person looks for.
				if (isNew) {
					delete has[ID];
					has[ID] = id;
				}
				now = { ...has };
			});
		}
		for (const [key, { value, means }] of Object.entries(wanted)) {
			// A note found again, whose settings are gone: what is the same as in 2ofMe came from there.
			if (value && (written.has(key) || key in note.wrote || isNew) && same(now[key], value)) note.wrote[key] = means ? `${mark(value)} ${mark(means)}` : mark(value);
			else if (!value && !(key in now)) delete note.wrote[key];
		}
	}

	/** Renames one of the plugin's folders, with its notes. The links to them follow. */
	async renameFolder(from: string, to: string): Promise<void> {
		const folder = this.app.vault.getAbstractFileByPath(from);
		if (!(folder instanceof TFolder) || from === to) return;
		const parent = to.split('/').slice(0, -1).join('/');
		if (parent) await this.folder(parent);
		await this.app.fileManager.renameFile(folder, to);
	}
}
