/* A made-up 2ofMe and a made-up vault, with the real plugin between them. Everyone here is made up. */
import { resolveObjectURL } from 'node:buffer';
import { createHash } from 'node:crypto';
import { mock } from 'node:test';
import type { App as RealApp, PluginManifest } from 'obsidian';
import type { Company, Person } from '../src/api';
import TwoOfMePlugin from '../src/main';
import type { ThisDevice, TwoOfMeData } from '../src/state';
import { App, BasesView, connections, DateValue, Modal, network, Notice, NullValue, Page, Platform, Plugin, RequestUrlParam, RequestUrlResponse, storage, TextValue, TFile } from './fake-obsidian';

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;

export function person(id: string, more: Partial<Person> = {}): Person {
	const name = id
		.split('-')
		.map((w) => w.charAt(0).toUpperCase() + w.slice(1))
		.join(' ');
	return { person: id, name, role: null, company: null, companyId: null, emails: [], phones: [], linkedin: null, lastTalked: null, photo: null, ...more };
}

export const DANA = person('dana-ortiz', {
	role: 'Head of Sales',
	company: 'Acme',
	companyId: 'acme.example',
	emails: ['dana@acme.example', 'dana@home.example'],
	phones: ['+1 555 0100'],
	linkedin: 'https://www.linkedin.com/in/dana-made-up',
	lastTalked: '2026-12-01',
});
export const ACME: Company = { company: 'acme.example', name: 'Acme', website: 'https://acme.example', industry: 'Tools', size: '51-200' };

interface Client {
	challenge?: string;
	code?: string;
}

/** Answers as our server does: docs/apps/how-the-obsidian-plugin-connects-to-2ofme.md. */
export class Server {
	account = 'mark-of-alex';
	people: Person[] = [DANA];
	companies: Company[] = [ACME];
	/** The text 2ofMe has, by person. */
	notes = new Map<string, string>();
	/** The photo 2ofMe has, by person. */
	photos = new Map<string, string>();
	/** Every request, as "PUT /obsidian/notes/dana-ortiz". */
	asked: string[] = [];
	requests: RequestUrlParam[] = [];
	online = true;
	pageSize = 500;
	/** What to answer instead, once each, before anything else. */
	next: (RequestUrlResponse | ((r: RequestUrlParam) => RequestUrlResponse | null | Promise<RequestUrlResponse | null>))[] = [];
	/** Each refresh key works once. */
	refresh = '';
	access = '';
	ended = new Set<string>();
	private readonly clients = new Map<string, Client>();
	private made = 0;

	private key(kind: string) {
		return `${kind}-${this.account}-${++this.made}`;
	}

	/** The person presses Allow in the browser: what comes back to Obsidian. */
	allow(address: string): Record<string, string> {
		const url = new URL(address);
		const ask = Object.fromEntries(url.searchParams);
		if (url.pathname !== '/authorize' || ask.scope !== 'obsidian' || ask.redirect_uri !== 'obsidian://2ofme') throw new Error(address);
		if (ask.code_challenge_method !== 'S256') throw new Error('no PKCE');
		const client = this.clients.get(ask.client_id ?? '');
		if (!client) throw new Error('unknown client');
		client.challenge = ask.code_challenge;
		client.code = this.key('code');
		return { action: '2ofme', code: client.code, state: ask.state ?? '' };
	}

	private keys(): RequestUrlResponse {
		this.access = this.key('access');
		this.refresh = this.key('refresh');
		return said(200, { access_token: this.access, refresh_token: this.refresh, expires_in: 3600, account: this.account });
	}

	async answer(request: RequestUrlParam): Promise<RequestUrlResponse> {
		const url = new URL(request.url);
		this.asked.push(`${request.method} ${url.pathname}`);
		this.requests.push(request);
		if (!this.online) throw new Error('net::ERR_INTERNET_DISCONNECTED');
		const instead = this.next.shift();
		const other = typeof instead === 'function' ? await instead(request) : instead;
		if (other) return other;
		if (url.pathname === '/register') {
			const id = this.key('client');
			this.clients.set(id, {});
			return said(200, { client_id: id });
		}
		if (url.pathname === '/token') return this.token(Object.fromEntries(new URLSearchParams(request.body)));
		if (url.pathname === '/revoke') {
			this.ended.add(new URLSearchParams(request.body).get('token') ?? '');
			return said(200, {});
		}
		if (request.headers.Authorization !== `Bearer ${this.access}`) return said(401, { error: 'Sign in to 2ofMe again from Obsidian.' });
		if (request.headers['X-2ofMe-Account'] !== this.account) return said(409, { error: 'The notes in this vault belong to another 2ofMe account.' });
		if (url.pathname === '/obsidian/counts') return said(200, { people: { '5': 1, '4': 2, '3': this.people.length, '2': 1200 } });
		if (url.pathname === '/obsidian/people') return this.page('people', this.people, url);
		if (url.pathname === '/obsidian/companies') return this.page('companies', this.companies, url);
		const whose = /^\/obsidian\/people\/(.+)\/photo$/.exec(url.pathname)?.[1];
		if (whose) {
			const photo = this.photos.get(decodeURIComponent(whose));
			if (photo === undefined) return said(404, { error: 'No photo of this person.' });
			return { ...said(200, null), arrayBuffer: new TextEncoder().encode(photo).buffer as ArrayBuffer };
		}
		const id = decodeURIComponent(url.pathname.replace('/obsidian/notes/', ''));
		if (request.method === 'DELETE') {
			this.notes.delete(id);
			return said(200, { ok: true });
		}
		if (!this.people.some((p) => p.person === id)) return said(404, { error: 'This person is no longer in 2ofMe.' });
		this.notes.set(id, (JSON.parse(request.body ?? '{}') as { text: string }).text);
		return said(200, { ok: true, changed: true });
	}

	private token(form: Record<string, string>): RequestUrlResponse {
		if (form.grant_type === 'refresh_token') {
			if (form.refresh_token !== this.refresh || this.ended.has(this.refresh)) return said(400, { error: 'invalid_grant' });
			return this.keys();
		}
		const client = this.clients.get(form.client_id ?? '');
		const proof = createHash('sha256').update(form.code_verifier ?? '').digest('base64url');
		if (!client?.code || client.code !== form.code || client.challenge !== proof) return said(400, { error: 'invalid_grant' });
		delete client.code;
		return this.keys();
	}

	private page(what: string, all: unknown[], url: URL): RequestUrlResponse {
		const at = Number(url.searchParams.get('cursor') || 0);
		const end = at + this.pageSize;
		return said(200, { [what]: all.slice(at, end), cursor: end < all.length ? String(end) : null });
	}

	count(what: string): number {
		return this.asked.filter((a) => a === what).length;
	}
}

export function said(status: number, json: unknown, headers: Record<string, string> = {}): RequestUrlResponse {
	return { status, json, headers, arrayBuffer: new ArrayBuffer(0) };
}

// Hashing runs on another thread, so how many turns it takes depends on the machine: it is counted, and waited for.
let hashing = 0;
const digest = crypto.subtle.digest.bind(crypto.subtle);
crypto.subtle.digest = async (...given) => {
	hashing++;
	try {
		return await digest(...given);
	} finally {
		hashing--;
	}
};

/** Lets everything already started finish. */
export async function settle(): Promise<void> {
	for (let quiet = 0; quiet < 60; quiet = hashing ? 0 : quiet + 1) await new Promise((done) => setImmediate(done));
}

/** Time goes by, as it does for the plugin's timers: in small steps at first, then in larger ones. */
export async function pass(ms: number): Promise<void> {
	for (let gone = 0; gone < ms; ) {
		const step = Math.min(ms - gone, gone < 5 * MINUTE ? 30 * SECOND : 5 * MINUTE);
		mock.timers.tick(step);
		await settle();
		gone += step;
	}
}

export class World {
	app = new App();
	server = new Server();
	plugin!: TwoOfMePlugin;
	/** The same plugin, as Obsidian holds it. */
	inObsidian!: Plugin;
	browser: string[] = [];

	/** `device`: a vault opened before, on the same computer. */
	constructor(device?: World) {
		mock.timers.reset();
		mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: new Date('2026-12-31T17:00:00Z') });
		network.answer = (request) => this.server.answer(request);
		Modal.shown = [];
		Notice.said = [];
		Platform.isMobile = false;
		Plugin.bases = true;
		if (device) this.app.secrets = device.app.secrets;
		else storage.clear();
		if (!device) connections.open.clear();
		Object.assign(connections, { unreadable: false, undone: false, stuck: false });
		Object.assign(globalThis, { open: (url: string) => this.browser.push(url) });
	}

	/** Obsidian opens, with the plugin on. */
	async open(): Promise<this> {
		this.plugin = new TwoOfMePlugin(this.app as unknown as RealApp, {} as PluginManifest);
		this.inObsidian = this.plugin as unknown as Plugin;
		await this.plugin.onload();
		await settle();
		return this;
	}
	async close(): Promise<void> {
		this.inObsidian.unload();
		await settle();
	}

	async signIn(): Promise<void> {
		await this.plugin.connect();
		this.inObsidian.protocol(this.server.allow(this.browser.at(-1) ?? ''));
		await settle();
	}
	/** Signed in, with a note for everyone. */
	async start(): Promise<this> {
		await this.open();
		await this.signIn();
		await this.plugin.makeNotes();
		await settle();
		await pass(10 * SECOND); // the notes just made settle
		this.server.asked = [];
		return this;
	}
	async sync(): Promise<void> {
		await this.plugin.syncNow();
		await settle();
	}

	file(path: string): TFile {
		const file = this.app.vault.getFileByPath(path);
		if (!file) throw new Error(`No ${path}. There is: ${this.paths().join(', ')}`);
		return file;
	}
	paths(): string[] {
		return this.app.vault
			.getMarkdownFiles()
			.map((f) => f.path)
			.sort();
	}
	properties(path: string): Record<string, unknown> {
		return this.app.metadataCache.getFileCache(this.file(path))?.frontmatter ?? {};
	}
	/** The person writes under the Properties. */
	async write(path: string, text: string): Promise<void> {
		const file = this.file(path);
		const end = file.content.indexOf('---\n', 4) + 4;
		await this.app.vault.modify(file, file.content.slice(0, end) + text);
	}
	async delete(path: string): Promise<void> {
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!file) throw new Error(`No ${path}`);
		await this.app.vault.delete(file);
		await settle();
	}

	get data(): TwoOfMeData {
		return JSON.parse(this.app.dataJson ?? '{}') as TwoOfMeData;
	}
	/** The photos kept on this device: each person and the number of their photo. */
	get photos(): Record<string, number> {
		const rows = [...(storage.get(this.device.photos)?.values() ?? [])] as { person: string; version: number }[];
		return Object.fromEntries(rows.map((r) => [r.person, r.version]));
	}
	/** Contacts, open, with everyone who has a note: who is shown, and what is in the photo or the initials. */
	list(): { view: BasesView; page: Page; faces: () => Promise<Record<string, string>> } {
		const page = new Page();
		const view = this.inObsidian.view?.factory({}, page);
		if (!view) throw new Error('No list');
		const value = (path: string, id: string) => {
			const words = this.properties(path)[id.replace('note.', '')];
			if (words === undefined || words === null) return new NullValue();
			return id === 'note.Last talked' ? new DateValue(words as string) : new TextValue(words as string);
		};
		const entries = this.paths()
			.filter((path) => path.startsWith('2ofMe/People/'))
			.map((path) => ({ file: this.file(path), getValue: (id: string) => value(path, id) }));
		view.data = { data: entries, groupedData: [{ hasKey: () => false, entries }] };
		view.config = { getOrder: () => ['file.name', 'note.Company', 'note.Note', 'note.Last talked'], getDisplayName: (id: string) => id };
		view.onDataUpdated();
		const faces = async () => {
			await settle(); // those kept on the device are read
			await pass(SECOND);
			const all = page.all('twoofme-who').map(async (who) => {
				const src = who.all('img')[0]?.attr.src as string | undefined;
				const shown = src ? await resolveObjectURL(src)?.text() : who.all('twoofme-face')[0]?.text;
				return [who.all('twoofme-name')[0]?.text ?? '', shown ?? 'nothing'] as const;
			});
			return Object.fromEntries(await Promise.all(all));
		};
		return { view, page, faces };
	}
	/** What this device still has to do. */
	get device(): ThisDevice {
		return this.app.loadLocalStorage('2ofme') as ThisDevice;
	}
	/** Another device's settings arrive with the vault. */
	async arrives(data: Partial<TwoOfMeData>): Promise<void> {
		this.app.dataJson = JSON.stringify({ ...this.data, ...data });
		await this.plugin.onExternalSettingsChange();
	}
	get status(): string {
		return this.inObsidian.status.text;
	}
	get said(): string[] {
		return Notice.said;
	}
	get windows(): Modal[] {
		return Modal.shown;
	}
	/** The plugin's page in Obsidian's settings, open. */
	async settings(): Promise<Page> {
		const tab = this.inObsidian.tab as unknown as { display(): void; containerEl: Page };
		tab.display();
		await settle();
		return tab.containerEl;
	}
}

export const DANA_NOTE = '2ofMe/People/Dana Ortiz.md';
export const ACME_NOTE = '2ofMe/Companies/Acme.md';

export function crowd(count: number): Person[] {
	return Array.from({ length: count }, (_, i) => person(`person-${String(i + 1).padStart(3, '0')}`));
}
