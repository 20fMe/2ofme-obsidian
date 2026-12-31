import { BasesEntry, BasesPropertyId, BasesView, DateValue, Keymap, NullValue, QueryController, Value } from 'obsidian';
import { CONTACTS_VIEW } from './contacts';

const NAME: BasesPropertyId = 'file.name';
const JOB: BasesPropertyId = 'note.Job';
/** Rows drawn at first, then each time the end comes near: some people have thousands. */
const ROWS = 100;

/** The first letter of the first and last names. */
export function initials(name: string): string {
	const words = name.split(/\s+/).filter((w) => /^\p{L}/u.test(w));
	return [words[0], words.length > 1 ? words.at(-1) : ''].map((w) => [...(w ?? '')][0] ?? '').join('').toUpperCase();
}

/** "2026-12-18" as "Dec 18", with its year when it isn't this one. Null when it isn't a day. */
export function day(value: string): string | null {
	const [, year, month, date] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(value) ?? [];
	if (!year) return null;
	const at = new Date(Number(year), Number(month) - 1, Number(date));
	return at.toLocaleDateString([], {
		month: 'short',
		day: 'numeric',
		...(at.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
	});
}

function said(value: Value | null): string {
	return value === null || value instanceof NullValue ? '' : value.toString();
}

/** Everyone in the People folder: photo, name and job, then the Properties the person picked in Obsidian's own menu. */
export class ContactsView extends BasesView {
	readonly type = CONTACTS_VIEW;
	private readonly page: HTMLElement;
	/** Obsidian's own page around it, which scrolls. */
	private readonly around: HTMLElement;
	/** Those drawn so far, by the path of the note. */
	private readonly drawn = new Map<string, { face: HTMLElement; name: string; photo?: string }>();
	private rest: Iterator<void> | null = null;

	constructor(
		controller: QueryController,
		container: HTMLElement,
		/** Finds the photo of the person whose note is at a path. */
		private readonly photos: () => (path: string) => string | undefined,
	) {
		super(controller);
		this.page = container.createDiv({ cls: 'twoofme-contacts' });
		this.around = container;
		this.registerDomEvent(container, 'scroll', () => {
			const { scrollTop, clientHeight, scrollHeight } = container;
			if (scrollTop + clientHeight * 2 > scrollHeight) this.more(ROWS);
		});
		this.register(() => this.page.remove());
	}

	shows(page: Element): boolean {
		return this.page === page;
	}

	onDataUpdated(): void {
		this.draw();
	}

	private draw(): void {
		if (!this.data) return;
		const { page, around } = this;
		const top = around.scrollTop;
		const rows = Math.max(this.drawn.size, ROWS); // as far as the person had scrolled
		page.empty();
		this.drawn.clear();
		this.rest = null;
		if (!this.data.data.length) {
			page.createDiv({ cls: 'twoofme-nobody', text: 'Nobody here.' });
			return;
		}
		this.rest = this.rows(page.createEl('table'));
		this.more(rows);
		around.scrollTop = top;
	}

	private more(rows: number): void {
		if (!this.rest) return;
		for (let n = 0; n < rows && this.rest; n++) if (this.rest.next().done) this.rest = null;
		this.faces();
	}

	/** Draws one more person each time it is asked. */
	private *rows(table: HTMLElement): Generator<void> {
		const columns = this.config.getOrder().filter((id) => id !== NAME);
		const jobBelow = !columns.includes(JOB);
		const filled = (id: BasesPropertyId) => this.data.data.find((e) => said(e.getValue(id)))?.getValue(id);
		const days = new Set(columns.filter((id) => filled(id) instanceof DateValue));
		const head = table.createEl('thead').createEl('tr');
		for (const id of [NAME, ...columns]) {
			head.createEl('th', { text: this.config.getDisplayName(id), cls: days.has(id) ? 'mod-day' : '', attr: { scope: 'col' } });
		}
		for (const group of this.data.groupedData) {
			const body = table.createEl('tbody');
			if (group.hasKey()) {
				const cell = body.createEl('tr', { cls: 'twoofme-group' }).createEl('th', { attr: { colspan: columns.length + 1, scope: 'rowgroup' } });
				group.key?.renderTo(cell, this.app.renderContext);
			}
			for (const entry of group.entries) {
				const row = body.createEl('tr');
				this.who(row.createEl('td'), entry, jobBelow);
				for (const id of columns) this.fill(row.createEl('td', { cls: days.has(id) ? 'mod-day' : '' }), entry.getValue(id));
				yield;
			}
		}
	}

	/** Shows the photos of now, and initials for those with none. */
	faces(): void {
		const photo = this.photos();
		for (const [path, one] of this.drawn) {
			const now = photo(path);
			if (now === one.photo) continue;
			one.photo = now;
			one.face.empty();
			if (now) one.face.createEl('img', { attr: { src: now, alt: '' } });
			else one.face.setText(initials(one.name));
		}
	}

	private who(cell: HTMLElement, entry: BasesEntry, jobBelow: boolean): void {
		const { path, basename } = entry.file;
		const link = cell.createEl('a', { cls: 'twoofme-who', href: path });
		const open = (e: MouseEvent) => {
			e.preventDefault();
			void this.app.workspace.openLinkText(path, '', Keymap.isModEvent(e));
		};
		link.addEventListener('click', open);
		link.addEventListener('auxclick', (e) => e.button === 1 && open(e));
		const face = link.createSpan({ cls: 'twoofme-face', text: initials(basename), attr: { 'aria-hidden': 'true' } });
		this.drawn.set(path, { face, name: basename });
		const words = link.createSpan({ cls: 'twoofme-words' });
		words.createSpan({ cls: 'twoofme-name', text: basename });
		const job = jobBelow && said(entry.getValue(JOB));
		if (job) words.createSpan({ cls: 'twoofme-job', text: job });
	}

	private fill(cell: HTMLElement, value: Value | null): void {
		const words = said(value);
		if (!value || !words) return;
		const date = value instanceof DateValue && day(words);
		if (date) cell.setText(date);
		else value.renderTo(cell.createDiv(), this.app.renderContext);
	}
}
