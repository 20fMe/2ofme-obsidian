import { App, getFrontMatterInfo, normalizePath, parseYaml, stringifyYaml, TFile, TFolder } from 'obsidian';
import { Company, Person } from './api';
import { mark, NoteState, TwoOfMeData } from './state';

/** The Property that says whose note this is. */
export const ID = '2ofMe ID';
/** Links between the plugin's own notes. Obsidian rewrites them when a note is renamed. */
const LINKS = ['Company', 'People'];

type Properties = Record<string, string | string[] | null>;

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

/** The notes the plugin makes in the vault: found by their id, wherever they were moved or renamed in its two folders. */
export class Notes {
	constructor(
		private readonly app: App,
		private readonly data: () => TwoOfMeData,
		/** A person's note is here that wasn't: new to this device, or deleted and put back. */
		private readonly back: (id: string) => void,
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
		const content = await this.app.vault.read(file);
		const info = getFrontMatterInfo(content);
		if (!info.exists) return null;
		try {
			if ((parseYaml(info.frontmatter) as Record<string, unknown> | null)?.[ID] !== id) return null;
		} catch {
			return null;
		}
		return content.slice(info.contentStart).replace(/^(?:[ \t]*\r?\n)+|\s+$/g, '');
	}

	/** Whose note a file says it is: '' for nobody's, null when its Properties can't be read. */
	private async idOf(file: TFile): Promise<string | null> {
		let properties: unknown = this.app.metadataCache.getFileCache(file)?.frontmatter;
		if (!properties) {
			// Obsidian hasn't read this note yet, or can't. Missing it here would make a second one.
			const info = getFrontMatterInfo(await this.app.vault.cachedRead(file));
			try {
				properties = info.exists ? parseYaml(info.frontmatter) : null;
			} catch {
				return null;
			}
		}
		const id = (properties as Record<string, unknown> | null)?.[ID];
		return typeof id === 'string' ? id : '';
	}

	/** Finds the plugin's notes again: moved while Obsidian was closed, put back, or made on another device. */
	async find(): Promise<void> {
		const data = this.data();
		const kinds: [string, Record<string, NoteState>][] = [
			[peopleFolder(data), data.peopleNotes],
			[companiesFolder(data), data.companyNotes],
		];
		for (const [folder, notes] of kinds) {
			// Another file took the place of a note, or its id was taken out: it is the person's own now.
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
			if (known && this.at(known, folder) && known.path !== file.path) continue; // a copy: the first one is the note
			const isNew = !known || known.deleted || !known.path;
			if (known) {
				known.path = file.path;
				delete known.deleted;
			} else notes[id] = { path: file.path, wrote: {} };
			if (isNew && notes === data.peopleNotes) this.back(id);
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
			const path = freePath(folder, name);
			await this.app.vault.create(path, `---\n${stringifyYaml({ [ID]: id })}---\n`);
			notes[id] = { path, wrote: {} };
		};
		for (const c of companies) await each(c.name, () => make(c.company, c.name, companiesFolder(data), data.companyNotes));
		for (const p of people) await each(p.name, () => make(p.person, p.name, peopleFolder(data), data.peopleNotes));

		const team = new Map<string, Person[]>();
		for (const p of people) {
			if (p.companyId) team.set(p.companyId, [...(team.get(p.companyId) ?? []), p]);
			const note = data.peopleNotes[p.person];
			const file = this.person(note);
			if (!note || !file) continue;
			const company = p.companyId ? this.company(data.companyNotes[p.companyId]) : null;
			await each(file.basename, () =>
				this.fill(p.person, file, note, {
					Job: p.role,
					Company: p.company && this.link(company, file.path, p.company),
					Email: p.emails[0] ?? null,
					Phone: p.phones[0] ?? null,
					LinkedIn: p.linkedin,
					'Last talked': p.lastTalked,
				}),
			);
		}
		for (const c of companies) {
			const note = data.companyNotes[c.company];
			const file = this.company(note);
			if (!note || !file) continue;
			const members = (team.get(c.company) ?? []).map((p) =>
				this.link(this.person(data.peopleNotes[p.person]), file.path, p.name),
			);
			await each(file.basename, () =>
				this.fill(c.company, file, note, {
					Website: c.website,
					Industry: c.industry,
					Size: c.size,
					People: members.length ? members : null,
				}),
			);
		}
		return failed;
	}

	/** Writes only what changed, and only where nothing is, or what the plugin itself wrote still is. */
	private async fill(id: string, file: TFile, note: NoteState, wanted: Properties): Promise<void> {
		const ours = (has: Record<string, unknown>, key: string) =>
			has[key] === undefined ||
			has[key] === null ||
			has[key] === '' ||
			(key in note.wrote && (LINKS.includes(key) || note.wrote[key] === mark(has[key])));
		const changes = (has: Record<string, unknown>, key: string) =>
			ours(has, key) && (wanted[key] ? !same(has[key], wanted[key]) : key in has && key in note.wrote);
		const keys = Object.keys(wanted);
		const isNew = Object.keys(note.wrote).length === 0;
		const cached = this.app.metadataCache.getFileCache(file)?.frontmatter;
		if (cached && cached[ID] !== id) return;
		let now = cached ?? {};
		if (!cached || keys.some((key) => changes(now, key))) {
			await this.app.fileManager.processFrontMatter(file, (has: Record<string, unknown>) => {
				if (has[ID] !== id) throw new Error('Not this note');
				for (const key of keys) {
					if (!changes(has, key)) continue;
					if (wanted[key]) has[key] = wanted[key];
					else delete has[key];
				}
				// The id reads as the last line, under what a person looks for.
				if (isNew) {
					delete has[ID];
					has[ID] = id;
				}
				now = { ...has };
			});
		}
		for (const key of keys) {
			if (wanted[key] && same(now[key], wanted[key])) note.wrote[key] = mark(wanted[key]);
			else if (!wanted[key] && !(key in now)) delete note.wrote[key];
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
