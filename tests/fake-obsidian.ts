/* A stand-in for Obsidian: a vault in memory, with only what the plugin uses. It behaves as Obsidian does where that
 * decides what happens to someone's writing: events, Properties, links, secret storage. */
import { parse, stringify } from 'yaml';

type Listener = (...args: never[]) => unknown;

class Events {
	private readonly listeners = new Map<string, Set<Listener>>();
	on(name: string, listener: Listener) {
		const all = this.listeners.get(name) ?? new Set();
		this.listeners.set(name, all.add(listener));
		return () => all.delete(listener);
	}
	trigger(name: string, ...args: unknown[]) {
		for (const listener of [...(this.listeners.get(name) ?? [])]) (listener as (...a: unknown[]) => unknown)(...args);
	}
}

export abstract class TAbstractFile {
	parent: TFolder | null = null;
	constructor(public path: string) {}
	get name() {
		return this.path.split('/').pop() ?? '';
	}
}

export class TFile extends TAbstractFile {
	stat = { mtime: Date.now(), ctime: Date.now(), size: 0 };
	content = '';
	get extension() {
		return this.name.split('.').pop() ?? '';
	}
	get basename() {
		return this.name.replace(/\.[^.]+$/, '');
	}
}

export class TFolder extends TAbstractFile {
	children: TAbstractFile[] = [];
}

export function normalizePath(path: string): string {
	return path.replace(/[\\/]+/g, '/').replace(/^\/+|\/+$/g, '') || '/';
}

export function getFrontMatterInfo(content: string) {
	const found = /^---[ \t]*\r?\n([\s\S]*?)(?:^|\r?\n)---[ \t]*(?:\r?\n|$)/m.exec(content);
	if (!found || found.index !== 0) return { exists: false, frontmatter: '', from: 0, to: 0, contentStart: 0 };
	const from = content.indexOf('\n') + 1;
	return { exists: true, frontmatter: found[1] ?? '', from, to: from + (found[1] ?? '').length, contentStart: found[0].length };
}

export const parseYaml = (text: string): unknown => parse(text);
export const stringifyYaml = (value: unknown): string => stringify(value);

export class Vault extends Events {
	readonly all = new Map<string, TAbstractFile>([['/', new TFolder('/')]]);

	getAbstractFileByPath(path: string) {
		return this.all.get(path) ?? null;
	}
	getFileByPath(path: string) {
		const file = this.all.get(path);
		return file instanceof TFile ? file : null;
	}
	getFolderByPath(path: string) {
		const folder = this.all.get(path);
		return folder instanceof TFolder ? folder : null;
	}
	getMarkdownFiles() {
		return [...this.all.values()].filter((f): f is TFile => f instanceof TFile && f.extension === 'md');
	}
	getAllFolders() {
		return [...this.all.values()].filter((f): f is TFolder => f instanceof TFolder && f.path !== '/');
	}
	private add(file: TAbstractFile) {
		const parent = this.getFolderByPath(file.path.split('/').slice(0, -1).join('/') || '/');
		if (!parent) throw new Error(`ENOENT: no folder for ${file.path}`);
		if ([...this.all.keys()].some((p) => p.toLowerCase() === file.path.toLowerCase())) throw new Error('File already exists.');
		file.parent = parent;
		parent.children.push(file);
		this.all.set(file.path, file);
	}
	private take(file: TAbstractFile) {
		this.all.delete(file.path);
		if (file.parent) file.parent.children = file.parent.children.filter((child) => child !== file);
	}
	async createFolder(path: string) {
		const folder = new TFolder(path);
		this.add(folder);
		this.trigger('create', folder);
		return folder;
	}
	async create(path: string, content: string) {
		if (/[\\:*?"<>|]/.test(path)) throw new Error('File name cannot contain any of the following characters: \\ : * ? " < > |');
		const file = new TFile(path);
		file.content = content;
		file.stat.size = content.length;
		this.add(file);
		this.trigger('create', file);
		return file;
	}
	async read(file: TFile) {
		if (this.all.get(file.path) !== file) throw new Error(`ENOENT: ${file.path}`);
		return file.content;
	}
	cachedRead(file: TFile) {
		return this.read(file);
	}
	async modify(file: TFile, content: string) {
		file.content = content;
		file.stat.size = content.length;
		file.stat.mtime = Date.now();
		this.trigger('modify', file);
	}
	async process(file: TFile, change: (content: string) => string) {
		const content = change(await this.read(file));
		await this.modify(file, content);
		return content;
	}
	/** Deleting a folder says so for each note in it. */
	async delete(file: TAbstractFile) {
		if (file instanceof TFolder) for (const child of [...file.children]) await this.delete(child);
		this.take(file);
		this.trigger('delete', file);
	}
	async rename(file: TAbstractFile, to: string) {
		const from = file.path;
		const children = file instanceof TFolder ? [...file.children] : [];
		this.take(file);
		file.path = to;
		this.add(file);
		this.trigger('rename', file, from);
		for (const child of children) await this.rename(child, `${to}/${child.name}`);
	}
}

export class App {
	vault = new Vault();
	/** Notes Obsidian hasn't read yet. */
	unread = new Set<string>();
	secrets = new Map<string, string>();
	secretStorage = {
		getSecret: (id: string) => this.secrets.get(id) ?? null,
		setSecret: (id: string, secret: string) => void this.secrets.set(id, secret),
	};
	metadataCache = Object.assign(new Events(), {
		getFileCache: (file: TFile): { frontmatter?: Record<string, unknown> } | null => {
			if (this.unread.has(file.path)) return null;
			const info = getFrontMatterInfo(file.content);
			try {
				const properties: unknown = info.exists ? parse(info.frontmatter) : null;
				return properties && typeof properties === 'object' ? { frontmatter: properties as Record<string, unknown> } : {};
			} catch {
				return {};
			}
		},
		fileToLinktext: (file: TFile, _from: string, _omit?: boolean) =>
			this.vault.getMarkdownFiles().filter((f) => f.basename === file.basename).length > 1 ? file.path.replace(/\.md$/, '') : file.basename,
		getFirstLinkpathDest: (link: string, _from: string): TFile | null =>
			this.vault.getFileByPath(`${link}.md`) ?? this.vault.getMarkdownFiles().find((f) => f.basename === link) ?? null,
	});
	constructor() {
		// Obsidian reads a note again after each change.
		for (const what of ['create', 'modify']) {
			this.vault.on(what, (file: TAbstractFile) => {
				if (file instanceof TFile) this.metadataCache.trigger('changed', file, file.content);
			});
		}
	}
	/** Kept on this device only: it doesn't travel with the vault. */
	local = new Map<string, string>();
	loadLocalStorage(key: string): unknown {
		const kept = this.local.get(key);
		return kept === undefined ? null : JSON.parse(kept);
	}
	saveLocalStorage(key: string, value: unknown) {
		this.local.set(key, JSON.stringify(value));
	}
	fileManager = {
		/** Throws on Properties that are not valid YAML, as Obsidian does. */
		processFrontMatter: async (file: TFile, change: (has: Record<string, unknown>) => void) => {
			const info = getFrontMatterInfo(file.content);
			const has = ((info.exists ? parse(info.frontmatter) : null) ?? {}) as Record<string, unknown>;
			change(has);
			const text = file.content.slice(info.contentStart);
			await this.vault.modify(file, `---\n${Object.keys(has).length ? stringify(has) : ''}---\n${text}`);
		},
		renameFile: (file: TAbstractFile, to: string) => this.vault.rename(file, to),
	};
	workspace = Object.assign(new Events(), {
		active: null as TFile | null,
		getActiveFile: () => this.workspace.active,
		getLeavesOfType: () => [],
		onLayoutReady: (ready: () => void) => ready(),
	});
	/** The plugin's data.json: words on disk, so nothing is shared by accident. */
	dataJson: string | null = null;

	leave() {
		this.show(null);
	}
	show(file: TFile | null) {
		this.workspace.active = file;
		this.workspace.trigger('file-open', file);
	}
}

/** The words, buttons and rows of a page. */
export class Page {
	rows: Setting[] = [];
	words: string[] = [];
	/** What is on it, in order. */
	inside: Page[] = [];
	tag = '';
	cls = '';
	attr: Record<string, unknown> = {};
	scrollTop = 0;
	clientHeight = 0;
	scrollHeight = 0;
	empty() {
		this.rows = [];
		this.words = [];
		this.inside = [];
	}
	createEl(tag: string, made: { text?: string; cls?: string; href?: string; attr?: Record<string, unknown> } = {}) {
		if (made.text) this.words.push(made.text);
		const page = Object.assign(new Page(), { tag, cls: made.cls ?? '', attr: made.attr ?? {}, words: made.text ? [made.text] : [] });
		this.inside.push(page);
		return page;
	}
	createDiv(made = {}) {
		return this.createEl('div', made);
	}
	createSpan(made = {}) {
		return this.createEl('span', made);
	}
	addEventListener() {}
	remove() {}
	/** Everything of one class or tag, however deep. */
	all(what: string): Page[] {
		return this.inside.flatMap((p) => [...(p.cls === what || p.tag === what ? [p] : []), ...p.all(what)]);
	}
	setText(words: string) {
		this.words = [words];
	}
	toggleClass() {}
	get text() {
		return this.words.join('\n');
	}
	row(name: string): Setting {
		const row = this.rows.find((r) => r.name === name);
		if (!row) throw new Error(`No "${name}" on the page. There is: ${this.rows.map((r) => r.name).join(', ')}`);
		return row;
	}
	button(words: string): ButtonComponent {
		const buttons = this.rows.flatMap((r) => r.buttons);
		const button = buttons.find((b) => b.words === words);
		if (!button) throw new Error(`No "${words}" button. There is: ${buttons.map((b) => b.words).join(', ')}`);
		return button;
	}
}

export class ButtonComponent {
	words = '';
	disabled = false;
	buttonEl = new Page();
	click: () => unknown = () => undefined;
	setButtonText(words: string) {
		this.words = words;
		return this;
	}
	setCta() {
		return this;
	}
	setDestructive() {
		return this;
	}
	setDisabled(disabled: boolean) {
		this.disabled = disabled;
		return this;
	}
	onClick(click: () => unknown) {
		this.click = click;
		return this;
	}
}

export class DropdownComponent {
	options: Record<string, string> = {};
	value = '';
	pick: (value: string) => unknown = () => undefined;
	selectEl = { empty: () => void (this.options = {}) };
	addOption(value: string, name: string) {
		this.options[value] = name;
		return this;
	}
	addOptions(options: Record<string, string>) {
		Object.assign(this.options, options);
		return this;
	}
	setValue(value: string) {
		this.value = value;
		return this;
	}
	getValue() {
		return this.value;
	}
	onChange(pick: (value: string) => unknown) {
		this.pick = pick;
		return this;
	}
}

export class Setting {
	name = '';
	desc = '';
	buttons: ButtonComponent[] = [];
	dropdowns: DropdownComponent[] = [];
	constructor(page: Page) {
		page.rows.push(this);
	}
	setName(name: string) {
		this.name = name;
		return this;
	}
	setDesc(desc: string) {
		this.desc = desc;
		return this;
	}
	addButton(make: (b: ButtonComponent) => unknown) {
		const button = new ButtonComponent();
		this.buttons.push(button);
		make(button);
		return this;
	}
	addDropdown(make: (d: DropdownComponent) => unknown) {
		const dropdown = new DropdownComponent();
		this.dropdowns.push(dropdown);
		make(dropdown);
		return this;
	}
}

export class PluginSettingTab {
	containerEl = new Page();
	constructor(
		readonly app: App,
		_plugin: unknown,
	) {}
	getSettingDefinitions(): { name: string; desc?: string; visible?: () => boolean; render: (row: Setting) => unknown }[] {
		return [];
	}
	private items: ReturnType<PluginSettingTab['getSettingDefinitions']> = [];
	update() {
		this.items = this.getSettingDefinitions();
		this.open();
	}
	/** Someone opens the page: Obsidian draws what it was told last, and doesn't ask again. */
	open() {
		this.containerEl.empty();
		for (const { name, desc = '', visible, render } of this.items) {
			// It draws the hidden ones too, and hides them.
			render(new Setting((visible?.() ?? true) ? this.containerEl : new Page()).setName(name).setDesc(desc));
		}
	}
}

export class Modal {
	/** Every window shown, the last one last. */
	static shown: Modal[] = [];
	contentEl = new Page();
	title = '';
	constructor(readonly app: App) {}
	setTitle(title: string) {
		this.title = title;
		return this;
	}
	open() {
		Modal.shown.push(this);
		this.onOpen();
	}
	close() {
		this.onClose();
	}
	onOpen() {}
	onClose() {}
}

export class SuggestModal<T> extends Modal {
	emptyStateText = '';
	setPlaceholder() {}
	onChooseSuggestion(_choice: T) {}
}

export class Notice {
	static said: string[] = [];
	constructor(words: string) {
		Notice.said.push(words);
	}
	hide() {}
}

export class Plugin {
	status = new Page();
	tab: PluginSettingTab | null = null;
	commands = new Map<string, () => unknown>();
	protocol: (params: Record<string, string>) => unknown = () => undefined;
	private readonly onClose: (() => unknown)[] = [];
	constructor(readonly app: App) {}

	async loadData(): Promise<unknown> {
		return this.app.dataJson === null ? null : JSON.parse(this.app.dataJson);
	}
	async saveData(data: unknown) {
		this.app.dataJson = JSON.stringify(data);
	}
	register(close: () => unknown) {
		this.onClose.push(close);
	}
	registerEvent(off: () => unknown) {
		this.onClose.push(off);
	}
	registerInterval(id: number) {
		this.onClose.push(() => clearInterval(id));
	}
	registerDomEvent() {}
	registerObsidianProtocolHandler(_action: string, handler: (params: Record<string, string>) => unknown) {
		this.protocol = handler;
	}
	addStatusBarItem() {
		return this.status;
	}
	/** Bases, Obsidian's own lists, are on. */
	static bases = true;
	view: { factory: (controller: unknown, container: unknown) => BasesView } | null = null;
	registerBasesView(_id: string, view: NonNullable<Plugin['view']>) {
		if (Plugin.bases) this.view = view;
		return Plugin.bases;
	}
	addSettingTab(tab: PluginSettingTab) {
		this.tab = tab;
		tab.update();
	}
	addCommand(command: { id: string; callback: () => unknown }) {
		this.commands.set(command.id, command.callback);
	}
	/** Obsidian closes, or the plugin is turned off. */
	unload() {
		for (const close of this.onClose) close();
	}
}

export function debounce(run: () => unknown, wait: number, again: boolean) {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const cancel = () => {
		clearTimeout(timer);
		timer = undefined;
	};
	const later = () => {
		if (timer !== undefined && !again) return;
		clearTimeout(timer);
		timer = setTimeout(() => {
			timer = undefined;
			run();
		}, wait);
	};
	const now = () => {
		if (timer === undefined) return;
		cancel();
		run();
	};
	return Object.assign(later, { cancel, run: now });
}

export const Platform = { isMobile: false };

export class BasesView {
	data: unknown;
	config: unknown;
	app = { renderContext: {}, workspace: {} };
	private readonly onClose: (() => unknown)[] = [];
	readonly on = new Map<string, () => unknown>();
	register(close: () => unknown) {
		this.onClose.push(close);
	}
	registerDomEvent(_page: unknown, event: string, does: () => unknown) {
		this.on.set(event, does);
	}
	unload() {
		for (const close of this.onClose) close();
	}
	onDataUpdated() {}
}
export class NullValue {}
export class TextValue {
	constructor(private readonly words: string) {}
	toString() {
		return this.words;
	}
	renderTo(page: Page) {
		page.setText(this.words);
	}
}
export class DateValue extends TextValue {}
export const Keymap = { isModEvent: () => false };

/** The device's own storage, by name then by person. Only what the plugin asks of it. */
export const storage = new Map<string, Map<string, unknown>>();
interface Connection {
	name: string;
	onversionchange?: () => void;
}
/** Those open now: a storage is deleted only once nothing holds it open. `unreadable`: it opens, and can't be read. `undone`: no change is kept. `stuck`: none can be deleted. */
export const connections = { open: new Set<Connection>(), unreadable: false, undone: false, stuck: false };
const answers = <T>(result: () => T) => {
	const request = { result: undefined as T, error: null, onsuccess: () => undefined, onupgradeneeded: () => undefined };
	setImmediate(() => {
		request.result = result();
		request.onupgradeneeded();
		request.onsuccess();
	});
	return request;
};
Object.assign(globalThis, {
	indexedDB: {
		open: (name: string) =>
			answers(() => {
				const rows = storage.get(name) ?? new Map<string, unknown>();
				storage.set(name, rows);
				const table = {
					getAll: () => {
						if (connections.unreadable) throw new Error('The storage is damaged');
						return answers(() => [...rows.values()]);
					},
					getAllKeys: () => answers(() => [...rows.keys()]),
				};
				/** Its changes are made together, or not at all. */
				const change = () => {
					const waiting: (() => void)[] = [];
					const made = { oncomplete: () => undefined, onabort: () => undefined, error: null, objectStore: () => changes };
					const changes = {
						...table,
						put: (row: { person: string }) => void waiting.push(() => rows.set(row.person, row)),
						delete: (person: string) => void waiting.push(() => rows.delete(person)),
						clear: () => void waiting.push(() => rows.clear()),
					};
					setImmediate(() => {
						if (connections.undone) return made.onabort();
						for (const one of waiting) one();
						made.oncomplete();
					});
					return made;
				};
				const db: Connection = { name };
				connections.open.add(db);
				return Object.assign(db, {
					createObjectStore: () => undefined,
					transaction: (_name: string, how?: string) => (how ? change() : { objectStore: () => table }),
					close: () => void connections.open.delete(db),
				});
			}),
		deleteDatabase: (name: string) => {
			const request = { result: undefined, error: null, onsuccess: () => undefined, onerror: () => undefined };
			const held = () => [...connections.open].filter((c) => c.name === name);
			for (const one of held()) one.onversionchange?.();
			const go = () => {
				if (connections.stuck) return void request.onerror();
				if (held().length) return void setImmediate(go);
				storage.delete(name);
				request.onsuccess();
			};
			setImmediate(go);
			return request;
		},
	},
});

export const addIcon = () => undefined;
export const setIcon = () => undefined;

export interface RequestUrlParam {
	url: string;
	method: string;
	headers: Record<string, string>;
	body?: string;
}
export interface RequestUrlResponse {
	status: number;
	headers: Record<string, string>;
	json: unknown;
	arrayBuffer: ArrayBuffer;
}

/** Who answers the plugin's requests: the test's own server. */
export const network: { answer: (request: RequestUrlParam) => Promise<RequestUrlResponse> } = {
	answer: () => Promise.reject(new Error('net::ERR_INTERNET_DISCONNECTED')),
};
export const requestUrl = (request: RequestUrlParam) => network.answer(request);

// What Obsidian adds to every page.
Object.assign(globalThis, { window: globalThis });
Object.defineProperty(Array.prototype, 'remove', {
	value(this: unknown[], item: unknown) {
		const at = this.indexOf(item);
		if (at >= 0) this.splice(at, 1);
	},
});
