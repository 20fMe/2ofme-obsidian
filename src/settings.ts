import { App, DropdownComponent, normalizePath, Notice, PluginSettingTab, setIcon, Setting, SettingDefinitionItem } from 'obsidian';
import { FolderPicker } from './folder-picker';
import { LOGO } from './icon';
import TwoOfMePlugin from './main';
import { companiesFolder, inside, peopleFolder } from './notes';

/** How close someone is in 2ofMe, and everyone closer. */
const LEVELS: Record<string, string> = {
	'5': 'Very close',
	'4': 'Close or closer',
	'3': 'Friendly or closer',
	'2': 'Acquaintance or closer',
};

function counted(people: number): string {
	return `${people.toLocaleString()} ${people === 1 ? 'person' : 'people'}`;
}

/** The plugin's tab in Obsidian's settings. */
export class TwoOfMeSettingTab extends PluginSettingTab {
	icon = LOGO;
	private asked = 0;

	constructor(
		app: App,
		private readonly plugin: TwoOfMePlugin,
	) {
		super(app, plugin);
	}

	/** Shows what changed, when the tab is open. */
	refresh(): void {
		this.update();
	}

	/**
	 * Every row, once. Obsidian keeps this list and draws it again each time the page opens, without asking for it again:
	 * what can change is read when a row is drawn.
	 */
	getSettingDefinitions(): SettingDefinitionItem[] {
		const { plugin } = this;
		const connected = () => plugin.api.connected;
		const made = () => plugin.data.madeFor === plugin.data.strength;
		let level!: DropdownComponent;
		return [
			{
				name: 'Connect to 2ofMe',
				desc: 'See who someone is at the top of their note. What you write in it goes to 2ofMe, and makes their brief better. Company notes and all your other notes stay in Obsidian.',
				visible: () => !connected(),
				render: (row) => {
					if (plugin.signedOut) row.setName('Sign in to 2ofMe again');
					row.addButton((b) => {
						b.setButtonText('Connect 2ofMe')
							.setCta()
							.onClick(() => void plugin.connect());
						setIcon(b.buttonEl.createSpan({ cls: 'twoofme-logo', prepend: true }), LOGO);
					});
				},
			},
			{
				name: 'Connected to 2ofMe',
				visible: connected,
				render: (row) => {
					row.addButton((b) => b.setButtonText('Disconnect').onClick(() => void plugin.disconnect()));
				},
			},
			{
				name: 'Who gets a note',
				desc: 'Based on how close you are in 2ofMe.',
				visible: connected,
				render: (row) => {
					row.addDropdown((d) => {
						level = d
							.addOptions(LEVELS)
							.setValue(String(plugin.data.strength))
							.onChange(async (value) => {
								plugin.data.strength = Number(value);
								await plugin.save();
								this.update();
							});
					});
				},
			},
			{ name: 'Where your notes go', visible: connected, render: (row) => this.where(row) },
			{
				name: 'Sync now',
				visible: () => connected() && made(),
				render: (row) => {
					row.setDesc(
						plugin.waiting
							? `${plugin.waiting === 1 ? '1 note hasn’t' : `${plugin.waiting} notes haven’t`} gone to 2ofMe yet. It tries again by itself.`
							: 'Your notes are updated when Obsidian opens, then every hour.',
					).addButton((b) => b.setButtonText('Sync now').onClick(() => void plugin.syncNow()));
				},
			},
			{
				name: 'Create notes',
				visible: () => connected() && !made(),
				render: (row) => {
					row.setDesc(
						`One per person${plugin.lists ? ', one per company, and Contacts, a list of everyone' : ', and one per company'}. These are new notes. The ones you already have don’t change, unless one in that folder has a person’s 2ofMe ID: what you wrote in it is sent.`,
					);
					if (connected()) void this.count(level, row); // drawn even while hidden: it is asked once, here
				},
			},
		];
	}

	/** Each choice says how many people it is, and so does the button. */
	private async count(level: DropdownComponent, create: Setting): Promise<void> {
		const { plugin } = this;
		const mine = ++this.asked;
		let counts: Record<string, number>;
		try {
			counts = await plugin.api.counts();
		} catch (e) {
			if (mine === this.asked)
				create.setDesc(plugin.api.connected ? "2ofMe can't be reached. Open this page again in a minute." : (e as Error).message);
			return;
		}
		if (mine !== this.asked) return;
		const now = level.getValue();
		level.selectEl.empty(); // made again, not renamed: Obsidian fits the field to its words when they are added
		for (const [value, name] of Object.entries(LEVELS)) level.addOption(value, `${name} (${counted(counts[value] ?? 0)})`);
		level.setValue(now);
		const people = counts[plugin.data.strength] ?? 0;
		create.addButton((b) =>
			b
				.setButtonText(`Create notes for ${counted(people)}`)
				.setCta()
				.setDisabled(people === 0)
				.onClick(async () => {
					b.setDisabled(true);
					await plugin.makeNotes();
				}),
		);
	}

	private where(row: Setting): void {
		const { plugin } = this;
		const { data } = plugin;
		const own = [peopleFolder(data), companiesFolder(data)];
		row.setDesc(`${own[0]} and ${own[1]}`).addButton((b) =>
			b.setButtonText('Change folder').onClick(() =>
				new FolderPicker(
					this.app,
					(f) => !own.some((o) => f.path === o || inside(f.path, o)),
					(path) => void this.rename(path, data.folder, (value) => (plugin.data.folder = value)),
				).open(),
			),
		);
	}

	private async rename(typed: string, before: string, set: (value: string) => void): Promise<void> {
		const { plugin } = this;
		const { data } = plugin;
		const to = normalizePath(typed.trim());
		const old = [peopleFolder(data), companiesFolder(data)] as const;
		if (typed.trim() && to !== '/' && to !== before) {
			set(to);
			const now = [peopleFolder(data), companiesFolder(data)] as const;
			if (now[0] === now[1] || now.some((path, i) => path !== old[i] && this.app.vault.getAbstractFileByPath(path))) {
				set(before);
				new Notice('There is already a folder with this name.');
			} else {
				try {
					await plugin.notes.renameFolder(old[0], now[0]);
					await plugin.notes.renameFolder(old[1], now[1]);
				} catch (e) {
					set(before);
					await plugin.notes.renameFolder(now[0], old[0]).catch(() => undefined); // both, or neither
					new Notice((e as Error).message);
				}
				if (data.folder === to) await plugin.contacts.move(before, to).catch((e: unknown) => console.error('2ofMe: the list stayed where it was', e));
			}
			await plugin.save();
		}
		this.update();
	}
}
