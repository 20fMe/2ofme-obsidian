import { App, normalizePath, stringifyYaml, TFile } from 'obsidian';
import { peopleFolder } from './notes';
import { TwoOfMeData } from './state';

/** The view a base names to be shown our way. It is written in people's files: it never changes. */
export const CONTACTS_VIEW = '2ofme-contacts';

const shows = (folder: string) => `file.inFolder(${JSON.stringify(folder)})`;

/** Contacts, the list of everyone who has a note: a base, Obsidian's own kind of list, that opens in our view. */
export class Contacts {
	constructor(
		private readonly app: App,
		private readonly data: () => TwoOfMeData,
	) {}

	get file(): TFile | null {
		const { contacts } = this.data();
		return contacts ? this.app.vault.getFileByPath(contacts.path) : null;
	}

	/** Made once. One that was deleted is made again only when `again` is set. */
	async make(again: boolean): Promise<void> {
		const data = this.data();
		if (data.contacts && (!again || this.file)) return this.follow();
		const people = peopleFolder(data);
		for (let n = 1; ; n++) {
			const path = normalizePath(`${data.folder}/Contacts${n === 1 ? '' : ` ${n}`}.base`);
			const there = this.app.vault.getAbstractFileByPath(path);
			// Ours, from before the plugin was uninstalled.
			const words = there instanceof TFile ? await this.app.vault.read(there) : '';
			if (this.data() !== data) return;
			if (words.includes(CONTACTS_VIEW)) {
				data.contacts = { path, shows: /file\.inFolder\("([^"]*)"\)/.exec(words)?.[1] ?? people };
				return this.follow();
			}
			if (there) continue;
			await this.app.vault.create(path, this.words(people));
			data.contacts = { path, shows: people };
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
					order: ['file.name', 'Company', 'Email', 'Last talked'],
					sort: [{ property: 'Last talked', direction: 'DESC' }],
				},
			],
		});
	}

	/** The People folder has another name, or is elsewhere: the list follows it. The rest of the file is the person's. */
	async follow(): Promise<void> {
		const { contacts } = this.data();
		const people = peopleFolder(this.data());
		const { file } = this;
		if (!contacts || !file || contacts.shows === people) return;
		const before = contacts.shows;
		await this.app.vault.process(file, (words) => words.split(shows(before)).join(shows(people)));
		contacts.shows = people;
	}

	/** The person chose another folder for their notes: a list still beside them goes along. */
	async move(from: string, to: string): Promise<void> {
		const { file } = this;
		if (file && file.path === `${from}/${file.name}` && !this.app.vault.getAbstractFileByPath(`${to}/${file.name}`)) {
			await this.app.fileManager.renameFile(file, `${to}/${file.name}`);
		}
		await this.follow();
	}
}
