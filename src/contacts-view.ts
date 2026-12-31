import { BasesEntry, BasesPropertyId, BasesView, Keymap, NullValue, QueryController, Value } from 'obsidian';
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
	private drawn = ROWS;

	constructor(
		controller: QueryController,
		container: HTMLElement,
		/** The photo of the person whose note this is. */
		private readonly photo: (path: string) => string | undefined,
	) {
		super(controller);
		this.page = container.createDiv({ cls: 'twoofme-contacts' });
		this.around = container;
		this.registerDomEvent(container, 'scroll', () => {
			const { scrollTop, clientHeight, scrollHeight } = container;
			if (this.drawn < this.data.data.length && scrollTop + clientHeight * 2 > scrollHeight) {
				this.drawn += ROWS;
				this.draw();
			}
		});
		this.register(() => this.page.remove());
	}

	shows(page: Element): boolean {
		return this.page === page;
	}

	onDataUpdated(): void {
		this.draw();
	}

	draw(): void {
		if (!this.data) return;
		const { page, around } = this;
		const top = around.scrollTop;
		page.empty();
		if (!this.data.data.length) {
			page.createDiv({ cls: 'twoofme-nobody', text: 'Nobody here.' });
			return;
		}
		const order = this.config.getOrder();
		const columns = order.filter((id) => id !== NAME);
		const jobBelow = !columns.includes(JOB);
		const days = new Set(columns.filter((id) => day(this.data.data.map((e) => said(e.getValue(id))).find(Boolean) ?? '')));
		const table = page.createEl('table');
		const head = table.createEl('thead').createEl('tr');
		for (const id of [NAME, ...columns]) {
			head.createEl('th', { text: this.config.getDisplayName(id), cls: days.has(id) ? 'mod-day' : '', attr: { scope: 'col' } });
		}
		let left = this.drawn;
		for (const group of this.data.groupedData) {
			if (left <= 0) break;
			const body = table.createEl('tbody');
			if (group.hasKey()) {
				const cell = body.createEl('tr', { cls: 'twoofme-group' }).createEl('th', { attr: { colspan: columns.length + 1, scope: 'rowgroup' } });
				group.key?.renderTo(cell, this.app.renderContext);
			}
			for (const entry of group.entries.slice(0, left)) {
				const row = body.createEl('tr');
				this.who(row.createEl('td'), entry, jobBelow);
				for (const id of columns) this.fill(row.createEl('td', { cls: days.has(id) ? 'mod-day' : '' }), entry.getValue(id));
			}
			left -= group.entries.length;
		}
		around.scrollTop = top;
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
		const photo = this.photo(path);
		const face = link.createSpan({ cls: 'twoofme-face', attr: { 'aria-hidden': 'true' } });
		if (photo) face.createEl('img', { attr: { src: photo, alt: '' } });
		else face.setText(initials(basename));
		const words = link.createSpan({ cls: 'twoofme-words' });
		words.createSpan({ cls: 'twoofme-name', text: basename });
		const job = jobBelow && said(entry.getValue(JOB));
		if (job) words.createSpan({ cls: 'twoofme-job', text: job });
	}

	private fill(cell: HTMLElement, value: Value | null): void {
		const words = said(value);
		if (!value || !words) return;
		const date = day(words);
		if (date) cell.setText(date);
		else value.renderTo(cell.createDiv(), this.app.renderContext);
	}
}
