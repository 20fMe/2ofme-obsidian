import { AbstractInputSuggest, App, TFolder } from 'obsidian';

/** Suggests the vault's folders while you type in a field. */
export class FolderSuggest extends AbstractInputSuggest<TFolder> {
	constructor(
		app: App,
		private readonly field: HTMLInputElement,
		private readonly offered: (folder: TFolder) => boolean,
		private readonly picked: (path: string) => void,
	) {
		super(app, field);
	}

	protected getSuggestions(typed: string): TFolder[] {
		const words = typed.trim().toLowerCase();
		return this.app.vault
			.getAllFolders()
			.filter((folder) => folder.path.toLowerCase().includes(words) && this.offered(folder))
			.sort((a, b) => a.path.localeCompare(b.path));
	}

	renderSuggestion(folder: TFolder, el: HTMLElement): void {
		el.setText(folder.path);
	}

	selectSuggestion(folder: TFolder): void {
		this.setValue(folder.path);
		this.close();
		this.picked(folder.path);
	}
}
