import { App, getFrontMatterInfo, normalizePath, parseYaml, stringifyYaml, TFile, TFolder } from 'obsidian';
import { Company, Person } from './api';
import { NoteState, TwoOfMeData } from './state';

/** The Property that says whose note this is. */
export const ID = '2ofMe ID';

type Properties = Record<string, string | string[] | null>;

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

/** The notes the plugin makes in the vault: found by their id, wherever they were moved or renamed. */
export class Notes {
	constructor(
		private readonly app: App,
		private readonly data: () => TwoOfMeData,
	) {}

	file(note: NoteState | undefined): TFile | null {
		return note ? this.app.vault.getFileByPath(note.path) : null;
	}

	/** What is written in a note under its Properties. */
	async text(file: TFile): Promise<string> {
		const content = await this.app.vault.read(file);
		return content.slice(getFrontMatterInfo(content).contentStart).trim();
	}

	private async idOf(file: TFile): Promise<string | null> {
		const cached = this.app.metadataCache.getFileCache(file);
		let properties: unknown = cached?.frontmatter;
		if (!cached) {
			// Obsidian hasn't read this note yet. Missing it here would make a second one.
			const info = getFrontMatterInfo(await this.app.vault.cachedRead(file));
			try {
				properties = info.exists ? parseYaml(info.frontmatter) : null;
			} catch {
				return null;
			}
		}
		const id = (properties as Record<string, unknown> | null | undefined)?.[ID];
		return typeof id === 'string' && id ? id : null;
	}

	/** Finds the plugin's notes again: moved while Obsidian was closed, or made on another device. */
	async find(): Promise<void> {
		const data = this.data();
		const kinds: [string, Record<string, NoteState>][] = [
			[peopleFolder(data), data.peopleNotes],
			[companiesFolder(data), data.companyNotes],
		];
		for (const file of this.app.vault.getMarkdownFiles()) {
			const kind = kinds.find(([folder]) => inside(file.path, folder));
			if (!kind) continue;
			const id = await this.idOf(file);
			if (!id) continue;
			const known = kind[1][id];
			if (!known) kind[1][id] = { path: file.path, wrote: [] };
			else if (!this.file(known)) known.path = file.path;
			if (known?.deleted && known.path === file.path) delete known.deleted;
		}
	}

	private async folder(path: string): Promise<void> {
		let partial = '';
		for (const part of path.split('/')) {
			partial = partial ? `${partial}/${part}` : part;
			if (!this.app.vault.getAbstractFileByPath(partial)) await this.app.vault.createFolder(partial);
		}
	}

	private freePath(folder: string, name: string): string {
		const base = `${folder}/${fileName(name)}`;
		let path = `${base}.md`;
		for (let n = 2; this.taken(path); n++) path = `${base} ${n}.md`;
		return normalizePath(path);
	}

	/** Mac and Windows treat "Dana" and "dana" as one file. */
	private taken(path: string): boolean {
		const cut = path.lastIndexOf('/');
		const folder = this.app.vault.getFolderByPath(path.slice(0, cut));
		const name = path.slice(cut + 1).toLowerCase();
		return folder?.children.some((child) => child.name.toLowerCase() === name) ?? false;
	}

	private link(file: TFile | null, from: string, name: string): string {
		if (!file) return name;
		const target = this.app.metadataCache.fileToLinktext(file, from, true);
		return target === file.basename ? `[[${target}]]` : `[[${target}|${file.basename}]]`;
	}

	/**
	 * Makes the notes that are missing, then brings the plugin's own Properties up to date in each.
	 * A note deleted here, or missing for a reason we can't see, is made again only when `again` is set.
	 */
	async write(people: Person[], companies: Company[], again: boolean): Promise<void> {
		const data = this.data();
		const make = async (id: string, name: string, folder: string, notes: Record<string, NoteState>) => {
			const known = notes[id];
			if (this.file(known) || (known && !again)) return;
			await this.folder(folder);
			const path = this.freePath(folder, name);
			await this.app.vault.create(path, `---\n${stringifyYaml({ [ID]: id })}---\n`);
			notes[id] = { path, wrote: [] };
		};
		for (const c of companies) await make(c.company, c.name, companiesFolder(data), data.companyNotes);
		for (const p of people) await make(p.person, p.name, peopleFolder(data), data.peopleNotes);

		const team = new Map<string, Person[]>();
		for (const p of people) {
			if (p.companyId) team.set(p.companyId, [...(team.get(p.companyId) ?? []), p]);
			const note = data.peopleNotes[p.person];
			const file = this.file(note);
			if (!note || !file) continue;
			const company = p.companyId ? this.file(data.companyNotes[p.companyId]) : null;
			await this.fill(file, note, {
				Job: p.role,
				Company: p.company && this.link(company, file.path, p.company),
				Email: p.emails[0] ?? null,
				Phone: p.phones[0] ?? null,
				LinkedIn: p.linkedin,
				'Last talked': p.lastTalked,
				[ID]: p.person,
			});
		}
		for (const c of companies) {
			const note = data.companyNotes[c.company];
			const file = this.file(note);
			if (!note || !file) continue;
			const members = (team.get(c.company) ?? []).map((p) =>
				this.link(this.file(data.peopleNotes[p.person]), file.path, p.name),
			);
			await this.fill(file, note, {
				Website: c.website,
				Industry: c.industry,
				Size: c.size,
				People: members.length ? members : null,
				[ID]: c.company,
			});
		}
	}

	/** Writes only what changed, and removes only what the plugin itself had written. */
	private async fill(file: TFile, note: NoteState, wanted: Properties): Promise<void> {
		const now = this.app.metadataCache.getFileCache(file)?.frontmatter;
		const differs = (has: Record<string, unknown>, key: string) => {
			const value = wanted[key];
			return value ? JSON.stringify(has[key]) !== JSON.stringify(value) : key in has && note.wrote.includes(key);
		};
		const keys = Object.keys(wanted);
		if (!now || keys.some((key) => differs(now, key))) {
			await this.app.fileManager.processFrontMatter(file, (has: Record<string, unknown>) => {
				const id = has[ID];
				for (const key of keys) {
					if (!differs(has, key)) continue;
					if (wanted[key]) has[key] = wanted[key];
					else delete has[key];
				}
				// The id reads as the last line, under what a person looks for.
				if (note.wrote.length === 0 && id !== undefined) {
					delete has[ID];
					has[ID] = id;
				}
			});
		}
		note.wrote = keys.filter((key) => wanted[key]);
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
