import { App, requestUrl, RequestUrlResponse } from 'obsidian';

/** Where the browser comes back after Allow. 2ofMe gives this plugin's key to no other address. */
export const CALLBACK = 'obsidian://2ofme';
const SCOPE = 'obsidian';
const SECRET = 'twoofme-sign-in';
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
	constructor(readonly seconds = 60) {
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
		throw new TryLater(Number(answer.headers['retry-after']) || 60);
	}
	return answer;
}

/** Everything the plugin asks 2ofMe, and the sign-in it asks with. */
export class TwoOfMeApi {
	private pending: Pending | null = null;
	private renewing: Promise<SignIn> | null = null;

	constructor(
		private readonly app: App,
		private readonly server: () => string,
		/** The account the notes in this vault belong to. Empty: none yet. */
		private readonly account: () => string,
	) {}

	/** The keys stay in Obsidian's own secret storage, never in the plugin's data.json, which travels with the vault. */
	private get signIn(): SignIn | null {
		const kept = this.app.secretStorage.getSecret(SECRET);
		if (!kept) return null;
		const signIn = JSON.parse(kept) as SignIn;
		return signIn.server === this.server() ? signIn : null;
	}

	private set signIn(signIn: SignIn | null) {
		this.app.secretStorage.setSecret(SECRET, signIn ? JSON.stringify(signIn) : '');
	}

	get connected(): boolean {
		return this.signIn !== null;
	}

	/** Registers this copy of the plugin, then gives the address where the person signs in and presses Allow. */
	async startSignIn(): Promise<string> {
		const answer = await send(
			`${this.server()}/register`,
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
		return `${this.server()}/authorize?${query.toString()}`;
	}

	/** The browser came back: the one-time code is traded for the keys. Gives the account they open. */
	async finishSignIn(params: Record<string, string>): Promise<string> {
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
		const whose = this.account();
		if (whose && whose !== signIn.account) {
			await this.end(signIn);
			throw new Refused(409, OTHER_ACCOUNT);
		}
		this.signIn = signIn;
		return signIn.account;
	}

	private async keys(client: string, form: Record<string, string>): Promise<SignIn> {
		const server = this.server();
		const answer = await send(
			`${server}/token`,
			'POST',
			{ 'Content-Type': 'application/x-www-form-urlencoded' },
			new URLSearchParams({ ...form, client_id: client }).toString(),
		);
		if (answer.status >= 400) throw new SignedOut('2ofMe asked you to sign in again.');
		const given = answer.json as { access_token: string; refresh_token: string; expires_in: number; account: string };
		return {
			server,
			account: given.account,
			client,
			access: given.access_token,
			refresh: given.refresh_token,
			until: Date.now() + given.expires_in * 1000,
		};
	}

	/** One renewal at a time: a refresh key works once, and two at once would end the sign-in. */
	private renew(signIn: SignIn): Promise<SignIn> {
		this.renewing ??= this.keys(signIn.client, { grant_type: 'refresh_token', refresh_token: signIn.refresh })
			.then((renewed) => (this.signIn = renewed))
			.catch((e: unknown) => {
				if (e instanceof SignedOut) this.signIn = null;
				throw e;
			})
			.finally(() => (this.renewing = null));
		return this.renewing;
	}

	/** Ends the sign-in on 2ofMe too. Offline, the keys still go from this device. */
	async disconnect(): Promise<void> {
		const signIn = this.signIn;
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

	private async ask<T>(method: string, path: string, body?: object): Promise<T> {
		let signIn = this.signIn;
		if (!signIn) throw new SignedOut('Connect to 2ofMe first.');
		if (this.renewing || signIn.until - Date.now() < 60_000) signIn = await this.renew(signIn);
		const once = (keys: SignIn) =>
			send(
				keys.server + path,
				method,
				{ Authorization: `Bearer ${keys.access}`, 'X-2ofMe-Account': this.account(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
				body ? JSON.stringify(body) : undefined,
			);
		let answer = await once(signIn);
		if (answer.status === 401) answer = await once(await this.renew(signIn));
		if (answer.status === 401) throw new SignedOut('2ofMe asked you to sign in again.');
		if (answer.status === 409) {
			// Another device's account came with the vault. Nothing was read or saved.
			await this.disconnect();
			throw new SignedOut(OTHER_ACCOUNT);
		}
		if (answer.status >= 400) {
			const said = answer.json as { error?: string };
			throw new Refused(answer.status, said.error ?? `2ofMe answered ${answer.status}.`);
		}
		return answer.json as T;
	}

	private async everything<T>(what: 'people' | 'companies', strength: number): Promise<T[]> {
		const all: T[] = [];
		let cursor: string | null = '';
		while (cursor !== null) {
			const query = new URLSearchParams({ strength: String(strength), cursor });
			const page: Record<string, T[]> & { cursor: string | null } = await this.ask(
				'GET',
				`/obsidian/${what}?${query.toString()}`,
			);
			all.push(...(page[what] ?? []));
			cursor = page.cursor;
		}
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

	async saveNote(person: string, text: string): Promise<void> {
		await this.ask('PUT', `/obsidian/notes/${encodeURIComponent(person)}`, { text });
	}

	async deleteNote(person: string): Promise<void> {
		await this.ask('DELETE', `/obsidian/notes/${encodeURIComponent(person)}`);
	}
}
