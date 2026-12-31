import { App, normalizePath, SuggestModal, TFolder } from 'obsidian';

interface Choice {
	path: string;
	/** Not in the vault yet. */
	isNew: boolean;
}

/** Lists the vault's folders to pick one, or makes one of the name typed. Works like Obsidian's own "Move file to". */
export class FolderPicker extends SuggestModal<Choice> {
	constructor(
		app: App,
		private readonly offered: (folder: TFolder) => boolean,
		private readonly picked: (path: string) => void,
	) {
		super(app);
		this.setPlaceholder('Pick a folder, or type a name for a new one');
		this.emptyStateText = 'Type a name for a new folder.';
	}

	getSuggestions(typed: string): Choice[] {
		const words = typed.trim().toLowerCase();
		const found = this.app.vault
			.getAllFolders()
			.filter((folder) => folder.path.toLowerCase().includes(words) && this.offered(folder))
			.map((folder) => ({ path: folder.path, isNew: false }))
			.sort((a, b) => a.path.localeCompare(b.path));
		const path = normalizePath(typed.trim());
		if (words && path !== '/' && !this.app.vault.getAllFolders().some((f) => f.path.toLowerCase() === path.toLowerCase())) {
			found.push({ path, isNew: true });
		}
		return found;
	}

	renderSuggestion(choice: Choice, el: HTMLElement): void {
		el.setText(choice.isNew ? `New folder: ${choice.path}` : choice.path);
	}

	onChooseSuggestion(choice: Choice): void {
		this.picked(choice.path);
	}
}
