import { App, requestUrl, RequestUrlResponse } from 'obsidian';
import { mark } from './state';

/** Where the browser comes back after Allow. 2ofMe gives this plugin's key to no other address. */
export const CALLBACK = 'obsidian://2ofme';
/** Set when the plugin is built (esbuild.config.mjs), never read from the vault: it is where what people write goes. */
declare const SERVER: string;
const SCOPE = 'obsidian';
const PENDING_MINUTES = 30;
const OTHER_ACCOUNT = 'The notes in this vault belong to another 2ofMe account. Sign in with that one, or use another vault.';

export interface Person {
	person: string;
	name: string;
	role: string | null;
	company: string | null;
	companyId: string | null;
	emails: string[];
	phones: string[];
	linkedin: string | null;
	lastTalked: string | null;
	/** A number that changes with their photo. Null: none. */
	photo: number | null;
}

export interface Company {
	company: string;
	name: string;
	website: string | null;
	industry: string | null;
	size: string | null;
}

interface SignIn {
	server: string;
	/** Whose it is: a mark 2ofMe gives each account, never its name. */
	account: string;
	client: string;
	access: string;
	refresh: string;
	/** When the access key stops working, in milliseconds. */
	until: number;
}

interface Pending {
	client: string;
	state: string;
	verifier: string;
	at: number;
}

/** The sign-in ended: the person has to connect again. */
export class SignedOut extends Error {}

/** 2ofMe can't be reached, or asked to wait. Worth trying again. */
export class TryLater extends Error {
	constructor(
		readonly seconds = 60,
		/** 2ofMe named the wait: nothing is sent before. */
		readonly asked = false,
	) {
		super('2ofMe did not answer');
	}
}

/** 2ofMe answered no. Trying the same thing again gives the same answer. */
export class Refused extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
	}
}

function base64url(bytes: Uint8Array): string {
	return btoa(String.fromCharCode(...bytes))
		.replace(/\+/g, '-')
		.replace(/\//g, '_')
		.replace(/=+$/, '');
}

function random(): string {
	return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

async function send(
	url: string,
	method: string,
	headers: Record<string, string>,
	body?: string,
): Promise<RequestUrlResponse> {
	let answer: RequestUrlResponse;
	try {
		answer = await requestUrl({ url, method, headers, body, throw: false });
	} catch {
		throw new TryLater();
	}
	if (answer.status === 429 || answer.status >= 500) {
		const wait = Number(Object.entries(answer.headers).find(([name]) => name.toLowerCase() === 'retry-after')?.[1]);
		throw new TryLater(wait || 60, wait > 0);
	}
	return answer;
}

/** Everything the plugin asks 2ofMe, and the sign-in it asks with. */
export class TwoOfMeApi {
	private pending: Pending | null = null;
	private renewing: Promise<SignIn> | null = null;
	/** Goes up when a sign-in ends, or another begins: an answer still on its way for the one before is dropped. */
	private turn = 0;
	/** Goes up when someone presses Connect: only the last one counts. */
	private attempt = 0;

	constructor(
		private readonly app: App,
		/** The account the notes in this vault belong to. Empty: none yet. */
		private readonly owner: () => string,
		/** The same, once someone signed in with it on this device. */
		private readonly account: () => string,
	) {}

	/** The keys stay in Obsidian's own secret storage, never in the plugin's data.json, which travels with the vault. */
	private get signIn(): SignIn | null {
		return this.kept(this.account());
	}

	private kept(account: string): SignIn | null {
		const kept = account && this.app.secretStorage.getSecret(this.secret(account));
		if (!kept) return null;
		const signIn = JSON.parse(kept) as SignIn;
		return signIn.server === SERVER && signIn.account === account ? signIn : null;
	}

	private set signIn(signIn: SignIn | null) {
		const account = signIn?.account ?? this.account();
		if (account) this.app.secretStorage.setSecret(this.secret(account), signIn ? JSON.stringify(signIn) : '');
	}

	/** One name for each account: some phones keep one storage for every vault, and two vaults can have two accounts. */
	private secret(account: string): string {
		return `twoofme-sign-in-${mark(account)}`;
	}

	get connected(): boolean {
		return this.signIn !== null;
	}

	/** Drops everything on its way. */
	halt(): void {
		this.turn++;
		this.renewing = null;
		this.pending = null;
	}

	/** Registers this copy of the plugin, then gives the address where the person signs in and presses Allow. */
	async startSignIn(): Promise<string> {
		const { turn } = this;
		const attempt = ++this.attempt;
		this.pending = null;
		const answer = await send(
			`${SERVER}/register`,
			'POST',
			{ 'Content-Type': 'application/json' },
			JSON.stringify({
				client_name: '2ofMe for Obsidian',
				redirect_uris: [CALLBACK],
				token_endpoint_auth_method: 'none',
				grant_types: ['authorization_code', 'refresh_token'],
				response_types: ['code'],
				scope: SCOPE,
			}),
		);
		if (answer.status >= 400) throw new Refused(answer.status, "2ofMe didn't start the sign-in.");
		const client = (answer.json as { client_id: string }).client_id;
		const verifier = random();
		const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
		if (turn !== this.turn || attempt !== this.attempt) throw new Refused(400, 'Press Connect again.');
		this.pending = { client, state: random(), verifier, at: Date.now() };
		const query = new URLSearchParams({
			response_type: 'code',
			client_id: client,
			redirect_uri: CALLBACK,
			scope: SCOPE,
			state: this.pending.state,
			code_challenge: base64url(new Uint8Array(digest)),
			code_challenge_method: 'S256',
		});
		return `${SERVER}/authorize?${query.toString()}`;
	}

	/** The browser came back: the one-time code is traded for the keys, kept once `own` has written whose vault it is. */
	async finishSignIn(params: Record<string, string>, own: (account: string, still: () => boolean) => Promise<void>): Promise<void> {
		const { turn, attempt } = this;
		const pending = this.pending;
		if (!pending || params.state !== pending.state || Date.now() - pending.at > PENDING_MINUTES * 60_000) {
			throw new Refused(400, 'This sign-in was not started here, or took too long. Press Connect again.');
		}
		this.pending = null;
		if (!params.code) throw new Refused(400, 'Nothing was connected.');
		const signIn = await this.keys(pending.client, {
			grant_type: 'authorization_code',
			code: params.code,
			code_verifier: pending.verifier,
			redirect_uri: CALLBACK,
		});
		try {
			// Not disconnected, turned off, or Connect pressed again, meanwhile.
			const still = () => turn === this.turn && attempt === this.attempt;
			if (!still()) throw new Refused(400, 'Press Connect again.');
			const whose = this.owner();
			if (whose && whose !== signIn.account) throw new Refused(409, OTHER_ACCOUNT);
			await own(signIn.account, still);
			if (this.owner() !== signIn.account || this.account() !== signIn.account) throw new Refused(409, OTHER_ACCOUNT);
		} catch (e) {
			await this.end(signIn);
			throw e;
		}
		this.renewing = null;
		this.signIn = signIn;
	}

	private async keys(client: string, form: Record<string, string>): Promise<SignIn> {
		const answer = await send(
			`${SERVER}/token`,
			'POST',
			{ 'Content-Type': 'application/x-www-form-urlencoded' },
			new URLSearchParams({ ...form, client_id: client }).toString(),
		);
		if (answer.status >= 400) throw new SignedOut('2ofMe asked you to sign in again.');
		const given = answer.json as { access_token: string; refresh_token: string; expires_in: number; account: string };
		return {
			server: SERVER,
			account: given.account,
			client,
			access: given.access_token,
			refresh: given.refresh_token,
			until: Date.now() + given.expires_in * 1000,
		};
	}

	/** One renewal at a time: a refresh key works once, and two at once would end the sign-in. */
	private renew(signIn: SignIn): Promise<SignIn> {
		if (this.renewing) return this.renewing;
		const { turn } = this;
		const renewing = this.keys(signIn.client, { grant_type: 'refresh_token', refresh_token: signIn.refresh })
			.then(async (renewed) => {
				// Turned off, or other settings came: kept for its own account, for next time.
				if (this.kept(signIn.account)?.refresh === signIn.refresh) this.signIn = renewed;
				else await this.end(renewed); // disconnected meanwhile: these keys open nothing
				if (turn !== this.turn) throw new SignedOut('Connect to 2ofMe first.');
				return renewed;
			})
			.catch((e: unknown) => {
				if (e instanceof SignedOut && turn === this.turn) this.signIn = null;
				throw e;
			})
			.finally(() => {
				if (this.renewing === renewing) this.renewing = null;
			});
		return (this.renewing = renewing);
	}

	/** Ends the sign-in on 2ofMe too. Offline, the keys still go from this device. */
	async disconnect(): Promise<void> {
		const signIn = this.signIn;
		this.halt();
		this.signIn = null;
		if (signIn) await this.end(signIn);
	}

	private async end(signIn: SignIn): Promise<void> {
		try {
			await send(
				`${signIn.server}/revoke`,
				'POST',
				{ 'Content-Type': 'application/x-www-form-urlencoded' },
				// 2ofMe's server refuses the request without a client_secret, even an empty one.
				new URLSearchParams({ token: signIn.refresh, client_id: signIn.client, client_secret: '' }).toString(),
			);
		} catch {
			// It ends by itself after 30 days unused.
		}
	}

	private async ask<T>(method: string, path: string, body?: object, turn = this.turn): Promise<T> {
		return (await this.answer(method, path, body, turn)).json as T;
	}

	private async answer(method: string, path: string, body?: object, turn = this.turn): Promise<RequestUrlResponse> {
		let signIn = this.signIn;
		if (!signIn || turn !== this.turn) throw new SignedOut('Connect to 2ofMe first.');
		const { account } = signIn;
		if (this.renewing || signIn.until - Date.now() < 60_000) signIn = await this.renew(signIn);
		const once = (keys: SignIn) => {
			// The keys took a moment, and this was for the sign-in before.
			if (turn !== this.turn) throw new SignedOut('Connect to 2ofMe first.');
			return send(
				keys.server + path,
				method,
				{ Authorization: `Bearer ${keys.access}`, 'X-2ofMe-Account': account, ...(body ? { 'Content-Type': 'application/json' } : {}) },
				body ? JSON.stringify(body) : undefined,
			);
		};
		let answer = await once(signIn);
		if (answer.status === 401) {
			const now = this.signIn;
			if (!now || turn !== this.turn) throw new SignedOut('Connect to 2ofMe first.');
			// Another request may have renewed them since.
			answer = await once(now.access === signIn.access ? await this.renew(now) : now);
		}
		if (answer.status === 401) {
			if (turn === this.turn) this.signIn = null;
			throw new SignedOut('2ofMe asked you to sign in again.');
		}
		if (answer.status === 409) {
			if (turn === this.turn) await this.disconnect();
			throw new SignedOut(OTHER_ACCOUNT);
		}
		if (answer.status >= 400) {
			const said = answer.json as { error?: string };
			throw new Refused(answer.status, said.error ?? `2ofMe answered ${answer.status}.`);
		}
		return answer;
	}

	private async everything<T>(what: 'people' | 'companies', strength: number): Promise<T[]> {
		const all: T[] = [];
		const { turn } = this;
		let cursor: string | null = '';
		while (cursor !== null) {
			const query = new URLSearchParams({ strength: String(strength), cursor });
			const page: Record<string, T[]> & { cursor: string | null } = await this.ask(
				'GET',
				`/obsidian/${what}?${query.toString()}`,
				undefined,
				turn,
			);
			all.push(...(page[what] ?? []));
			cursor = page.cursor;
		}
		if (turn !== this.turn) throw new SignedOut('Connect to 2ofMe first.');
		return all;
	}

	people(strength: number): Promise<Person[]> {
		return this.everything<Person>('people', strength);
	}

	/** How many people each level gives, by level. */
	async counts(): Promise<Record<string, number>> {
		return (await this.ask<{ people: Record<string, number> }>('GET', '/obsidian/counts')).people;
	}

	companies(strength: number): Promise<Company[]> {
		return this.everything<Company>('companies', strength);
	}

	/** Their photo, a JPEG. */
	async photo(person: string): Promise<ArrayBuffer> {
		return (await this.answer('GET', `/obsidian/people/${encodeURIComponent(person)}/photo`)).arrayBuffer;
	}

	async saveNote(person: string, text: string): Promise<void> {
		await this.ask('PUT', `/obsidian/notes/${encodeURIComponent(person)}`, { text });
	}

	async deleteNote(person: string): Promise<void> {
		await this.ask('DELETE', `/obsidian/notes/${encodeURIComponent(person)}`);
	}
}
