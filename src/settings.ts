import { App, normalizePath, Notice, PluginSettingTab, Setting } from 'obsidian';
import TwoOfMePlugin from './main';
import { companiesFolder, peopleFolder } from './notes';

/** How close someone is in 2ofMe, and everyone closer. */
const LEVELS: Record<string, string> = {
	'5': 'Very close',
	'4': 'Close or closer',
	'3': 'Friendly or closer',
	'2': 'Acquaintance or closer',
};

/** The plugin's tab in Obsidian's settings. */
export class TwoOfMeSettingTab extends PluginSettingTab {
	private shown = false;
	private asked = 0;

	constructor(
		app: App,
		private readonly plugin: TwoOfMePlugin,
	) {
		super(app, plugin);
	}

	/** Shows what changed, when the tab is open. */
	refresh(): void {
		if (this.shown) this.display();
	}

	hide(): void {
		this.shown = false;
	}

	display(): void {
		this.shown = true;
		const { containerEl, plugin } = this;
		const { data } = plugin;
		containerEl.empty();

		if (!plugin.api.connected) {
			new Setting(containerEl)
				.setName('Connect to 2ofMe')
				.setDesc(
					'See who someone is at the top of their note. What you write in it goes to 2ofMe, and makes their brief better. Company notes and all your other notes stay in Obsidian.',
				)
				.addButton((b) =>
					b
						.setButtonText('Connect 2ofMe')
						.setCta()
						.onClick(() => void plugin.connect()),
				);
			return;
		}

		new Setting(containerEl)
			.setName('Connected to 2ofMe')
			.addButton((b) => b.setButtonText('Disconnect').onClick(() => void plugin.disconnect()));

		new Setting(containerEl)
			.setName('Who gets a note')
			.setDesc('Based on how close you are in 2ofMe.')
			.addDropdown((d) =>
				d
					.addOptions(LEVELS)
					.setValue(String(data.strength))
					.onChange(async (value) => {
						data.strength = Number(value);
						await plugin.save();
						this.display();
					}),
			);

		this.folder('Create folders in', data.folder, (value) => (data.folder = value));
		this.folder('People folder name', data.people, (value) => (data.people = value));
		this.folder('Companies folder name', data.companies, (value) => (data.companies = value));

		if (data.madeFor === data.strength) {
			new Setting(containerEl)
				.setName('Sync now')
				.setDesc('Your notes are updated when Obsidian opens, then every hour.')
				.addButton((b) => b.setButtonText('Sync now').onClick(() => void plugin.syncNow()));
			return;
		}
		const row = new Setting(containerEl)
			.setName('Create notes')
			.setDesc('One per person, and one per company. These are new notes. The ones you already have don’t change.');
		void this.offer(row);
	}

	/** The button says how many people that is, so it waits for the count. */
	private async offer(row: Setting): Promise<void> {
		const { plugin } = this;
		const mine = ++this.asked;
		let people: number;
		try {
			people = (await plugin.api.people(plugin.data.strength)).length;
		} catch (e) {
			if (mine === this.asked) row.setDesc(plugin.api.connected ? "2ofMe can't be reached. Open this page again in a minute." : (e as Error).message);
			return;
		}
		if (mine !== this.asked) return;
		row.addButton((b) =>
			b
				.setButtonText(`Create notes for ${people} ${people === 1 ? 'person' : 'people'}`)
				.setCta()
				.setDisabled(people === 0)
				.onClick(async () => {
					b.setDisabled(true);
					await plugin.makeNotes();
				}),
		);
	}

	/** Saved when you leave the field, not at each letter: the folder in the vault is renamed with it. */
	private folder(name: string, value: string, set: (value: string) => void): void {
		new Setting(this.containerEl).setName(name).addText((text) => {
			text.setValue(value);
			text.inputEl.addEventListener('change', () => void this.rename(text.getValue(), value, set));
		});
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
					new Notice((e as Error).message);
				}
			}
			await plugin.save();
		}
		this.display();
	}
}
