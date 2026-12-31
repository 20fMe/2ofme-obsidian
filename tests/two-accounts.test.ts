// One account's words and people never reach another's. Two accounts can each have a dana-ortiz.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mark, TwoOfMeData } from '../src/state';
import { DANA, DANA_NOTE, HOUR, MINUTE, pass, said, SECOND, settle, World } from './world';

const BLAKE = 'mark-of-blake';

/** Alex's vault, on a device where Blake is signed in too: Blake's settings can arrive at any time. */
async function alex(): Promise<World> {
	const w = await new World().start();
	const signIn = JSON.parse(w.app.secrets.get(`twoofme-sign-in-${mark('mark-of-alex')}`) ?? '') as object;
	w.app.secrets.set(`twoofme-sign-in-${mark(BLAKE)}`, JSON.stringify({ ...signIn, account: BLAKE, access: 'access-blake', refresh: 'refresh-blake', until: Date.now() + 9 * HOUR }));
	return w;
}

function blakes(w: World): Partial<TwoOfMeData> {
	return { account: BLAKE, peopleNotes: { 'dana-ortiz': { path: DANA_NOTE, wrote: {} } } };
}

/** Holds the first answer that matches, until it is let go. */
function hold(w: World, what: RegExp): () => void {
	const real = w.server.answer.bind(w.server);
	let go = () => {};
	let held = false;
	w.server.answer = async (r) => {
		const said = await real(r);
		if (!held && what.test(`${r.method} ${r.url}`)) {
			held = true;
			await new Promise<void>((done) => (go = done));
		}
		return said;
	};
	return () => go();
}

test("Alex's people arrive after Blake's settings: nothing is written", async () => {
	const w = await alex();
	w.server.people = [{ ...DANA, role: "What Alex's 2ofMe says" }];
	const go = hold(w, /GET .*people/);
	void w.plugin.syncNow();
	await settle();
	const { content } = w.file(DANA_NOTE);
	await w.arrives(blakes(w));
	w.server.online = false;
	go();
	await settle();
	assert.equal(w.file(DANA_NOTE).content, content);
});

test("Blake's settings arrive while Alex's people are being written: it stops there", async () => {
	const w = await alex();
	w.server.people = Array.from({ length: 5 }, (_, i) => ({ ...DANA, person: `new-${i}`, name: `New ${i}` }));
	const create = w.app.vault.create.bind(w.app.vault);
	let made = 0;
	w.app.vault.create = async (path, content) => {
		if (++made === 2) {
			w.server.online = false;
			await w.arrives(blakes(w));
		}
		return create(path, content);
	};
	await w.plugin.syncNow();
	await settle();
	assert.equal(made, 2);
});

for (const text of ["Alex's words", '']) {
	test(`Blake's settings arrive while Alex's note is being read (${text || 'emptied'}): it goes to neither`, async () => {
		const w = await alex();
		if (!text) {
			await w.write(DANA_NOTE, 'Before');
			await pass(MINUTE);
		}
		w.server.requests = [];
		const read = w.app.vault.read.bind(w.app.vault);
		let go = () => {};
		w.app.vault.read = async (file) => {
			const content = await read(file);
			await new Promise<void>((done) => (go = done));
			return content;
		};
		await w.write(DANA_NOTE, text);
		await pass(5 * SECOND);
		w.app.vault.read = read;
		await w.arrives(blakes(w));
		go();
		await pass(5 * SECOND);
		assert.deepEqual(w.server.requests.filter((r) => /notes/.test(r.url)), []);
	});
}

test("Alex's question about deletes closes when Blake's settings arrive, and deletes nothing of Blake's", async () => {
	const w = new World();
	w.server.people = Array.from({ length: 11 }, (_, i) => ({ ...DANA, person: `p-${i}`, name: `P ${i}` }));
	await w.start();
	for (const path of w.paths().filter((p) => p.includes('People'))) await w.write(path, 'Hello');
	await pass(MINUTE);
	await w.delete('2ofMe/People');
	await pass(MINUTE);
	assert.equal(w.windows.length, 1);
	await w.arrives({ account: BLAKE });
	w.windows[0]?.contentEl.button('Delete from 2ofMe').click();
	await settle();
	assert.equal(w.device.account, 'mark-of-alex');
	assert.equal(Object.keys(w.device.gone).length, 11, 'still to ask, when it is the vault of Alex again');
	assert.equal(w.server.notes.size, 11);
});

test("the answer to Alex's delete changes nothing of Blake's", async () => {
	const w = await alex();
	await w.write(DANA_NOTE, 'Hello');
	await pass(MINUTE);
	const go = hold(w, /DELETE/);
	await w.delete(DANA_NOTE);
	await pass(65 * SECOND);
	await w.arrives(blakes(w));
	go();
	await settle();
	assert.deepEqual(w.data.peopleNotes, blakes(w).peopleNotes);
});

test('two vaults on one phone, with two accounts: one disconnected leaves the other connected', async () => {
	const a = await new World().start();
	const b = new World();
	b.app.secrets = a.app.secrets;
	b.server.account = BLAKE;
	await b.start();
	assert.equal(a.plugin.api.connected, true);
	await b.plugin.disconnect();
	assert.equal(b.plugin.api.connected, false);
	assert.equal(a.plugin.api.connected, true);
});

test('a first import stopped halfway still belongs to its account', async () => {
	const w = await new World().open();
	await w.signIn();
	const create = w.app.vault.create.bind(w.app.vault);
	w.app.vault.create = async (path, content) => {
		const file = await create(path, content);
		w.plugin.save = () => Promise.resolve(); // the computer goes off here
		return file;
	};
	await w.plugin.makeNotes();
	await w.close();
	w.app.vault.create = create;
	await w.open();
	await w.plugin.disconnect();
	assert.equal(w.data.account, 'mark-of-alex');
});

test('a first download that fails leaves the vault free for another account', async () => {
	const w = await new World().open();
	await w.signIn();
	w.server.online = false;
	await w.plugin.makeNotes();
	await w.plugin.disconnect();
	assert.equal(w.data.account, '');
});

test("Blake's settings arrive in Alex's vault, with both signed in and a connection: nothing is asked, read or written until someone signs in", async () => {
	const w = await alex();
	const { content } = w.file(DANA_NOTE);
	await w.arrives({ ...blakes(w), madeFor: 3 });
	w.server.requests = [];
	await w.write(DANA_NOTE, "Alex's words");
	const now = w.file(DANA_NOTE).content;
	await w.plugin.syncNow();
	await pass(3 * HOUR);
	assert.deepEqual(w.server.requests, []);
	assert.equal(w.file(DANA_NOTE).content, now);
	assert.notEqual(now, content);
});

test("Alex's settings come back: what was waiting goes, to Alex", async () => {
	const w = await alex();
	const alexs = w.data;
	await w.write(DANA_NOTE, "Alex's words");
	await w.arrives(blakes(w));
	await pass(MINUTE);
	await w.arrives(alexs);
	await pass(2 * HOUR);
	assert.equal(w.server.notes.get('dana-ortiz'), "Alex's words");
});

test("Blake's settings arrive while Alex's text is on its way out, or the keys are renewed: Blake's keys are never used", async () => {
	for (const what of [/PUT/, /token/]) {
		const w = await alex();
		if (what.source === 'token') await pass(2 * HOUR);
		w.server.requests = [];
		if (what.source === 'token') w.server.access = 'expired';
		const go = hold(w, what);
		await w.write(DANA_NOTE, "Alex's words");
		await pass(5 * SECOND);
		await w.arrives(blakes(w));
		go();
		await pass(MINUTE);
		assert.equal(w.server.requests.some((r) => r.headers['X-2ofMe-Account'] === BLAKE), false);
	}
});

test('a copied vault, on a phone that keeps one storage for all of them, asks nothing until someone connects it', async () => {
	const a = await new World().start();
	const b = new World();
	b.app.secrets = a.app.secrets;
	b.server = a.server;
	b.app.dataJson = a.app.dataJson;
	await b.app.vault.createFolder('2ofMe');
	await b.app.vault.createFolder('2ofMe/People');
	await b.app.vault.create(DANA_NOTE, a.file(DANA_NOTE).content + 'Words of this vault');
	b.server.requests = [];
	await b.open();
	await pass(2 * HOUR);
	assert.deepEqual(b.server.requests, []);
	assert.equal(b.plugin.api.connected, false);
});

test("Alex disconnects during the first download, and Blake connects: none of Alex's people are written", async () => {
	const w = await new World().open();
	await w.signIn();
	const go = hold(w, /GET .*people/);
	void w.plugin.makeNotes();
	await settle();
	await w.plugin.disconnect();
	w.server.account = BLAKE;
	await w.signIn();
	assert.equal(w.data.account, BLAKE);
	go();
	await pass(MINUTE);
	assert.deepEqual(w.paths(), []);
	assert.equal(w.data.madeFor, 0);
});

test("2ofMe asked Alex to wait: Blake doesn't", async () => {
	const w = await alex();
	w.server.next = [said(429, {}, { 'retry-after': '3000' })];
	await w.write(DANA_NOTE, 'Hello');
	await pass(5 * SECOND);
	w.server.account = BLAKE;
	await w.arrives({ ...blakes(w), madeFor: 3 });
	await w.signIn();
	await w.write(DANA_NOTE, "Blake's words");
	await pass(MINUTE);
	assert.equal(w.server.notes.get('dana-ortiz'), "Blake's words");
});

test("Blake's settings and notes arrive just before Alex's first note is made: none of Alex's details go in them", async () => {
	const w = await new World().open();
	await w.signIn();
	const save = w.inObsidian.saveData.bind(w.inObsidian);
	w.inObsidian.saveData = async (data) => {
		await save(data);
		if (!(data as TwoOfMeData).begun) return;
		w.inObsidian.saveData = save;
		await w.app.vault.createFolder('2ofMe');
		await w.app.vault.createFolder('2ofMe/People');
		await w.app.vault.create(DANA_NOTE, '---\nJob: CFO\n2ofMe ID: dana-ortiz\n---\n');
		await w.arrives({ ...blakes(w), madeFor: 3 });
	};
	await w.plugin.makeNotes();
	await pass(HOUR);
	assert.deepEqual(w.properties(DANA_NOTE), { Job: 'CFO', '2ofMe ID': 'dana-ortiz' });
});

test('settings from before the first note come back: the vault is still its account’s', async () => {
	const w = await new World().open();
	await w.signIn();
	const older = w.data;
	await w.plugin.makeNotes();
	await settle();
	await w.arrives(older);
	await w.plugin.disconnect();
	w.server.account = BLAKE;
	await w.signIn();
	assert.equal(w.data.account, 'mark-of-alex');
	assert.equal(w.plugin.api.connected, false);
});

test('disconnected in one vault, connected in another of the same phone: the first stays disconnected', async () => {
	const a = await new World().start();
	await a.plugin.disconnect();
	const b = new World();
	b.app.secrets = a.app.secrets;
	await b.start();
	await a.close();
	b.server.asked = [];
	await a.open();
	assert.equal(a.plugin.api.connected, false);
	assert.deepEqual(b.server.asked, []);
});

test('Connect pressed again: the first sign-in, still on its way, connects nobody', async () => {
	const w = await new World().open();
	await w.plugin.connect();
	const go = hold(w, /token/);
	w.inObsidian.protocol(w.server.allow(w.browser.at(-1) ?? ''));
	await settle();
	w.server.account = BLAKE;
	await w.plugin.connect();
	go();
	await settle();
	assert.equal(w.plugin.api.connected, false);
	w.inObsidian.protocol(w.server.allow(w.browser.at(-1) ?? ''));
	await settle();
	assert.equal(w.data.account, BLAKE);
});

test("Blake's sign-in cannot be written down: Alex's delete still waits, and goes", async () => {
	const w = await new World().start();
	await w.write(DANA_NOTE, 'Hello');
	await pass(MINUTE);
	w.server.online = false;
	await w.delete(DANA_NOTE);
	await pass(2 * MINUTE);
	w.server.online = true;
	const alexs = w.data;
	w.server.account = BLAKE;
	await w.arrives(blakes(w));
	const save = w.inObsidian.saveData.bind(w.inObsidian);
	w.inObsidian.saveData = () => Promise.reject(new Error('disk full'));
	await w.signIn();
	w.inObsidian.saveData = save;
	assert.equal(w.server.notes.size, 1);
	w.server.account = 'mark-of-alex';
	await w.close();
	w.app.dataJson = JSON.stringify(alexs);
	await w.open();
	await w.signIn();
	await pass(HOUR);
	assert.equal(w.server.notes.size, 0);
});

test('settings that name nobody come back: only its account can sign in, until the plugin is uninstalled', async () => {
	const w = await new World().start();
	await w.arrives({ account: '', madeFor: 0, begun: false, peopleNotes: {}, companyNotes: {} });
	w.server.account = BLAKE;
	await w.signIn();
	assert.equal(w.plugin.api.connected, false);
	assert.equal(w.data.account, '');
	await w.close();
	w.app.dataJson = null;
	await w.open();
	await w.signIn();
	assert.equal(w.data.account, BLAKE);
});

/** Runs something while the sign-in is being written down. */
function duringSave(w: World, run: () => Promise<unknown>): void {
	const save = w.inObsidian.saveData.bind(w.inObsidian);
	w.inObsidian.saveData = async (data) => {
		w.inObsidian.saveData = save;
		await save(data);
		await run();
	};
}

test('Connect pressed again while the first sign-in is being written down: only the last one connects', async () => {
	const w = await new World().open();
	await w.plugin.connect();
	const back = w.server.allow(w.browser.at(-1) ?? '');
	duringSave(w, async () => {
		w.server.account = BLAKE;
		await w.plugin.connect();
	});
	w.inObsidian.protocol(back);
	await settle();
	assert.equal(w.plugin.api.connected, false);
	w.inObsidian.protocol(w.server.allow(w.browser.at(-1) ?? ''));
	await settle();
	assert.equal(w.data.account, BLAKE);
	assert.equal(w.plugin.api.connected, true);
});

test("Alex's settings come back while Blake's sign-in is being written down: Alex's delete still goes", async () => {
	const w = await new World().start();
	await w.write(DANA_NOTE, 'Hello');
	await pass(MINUTE);
	w.server.online = false;
	await w.delete(DANA_NOTE);
	await pass(2 * MINUTE);
	w.server.online = true;
	const alexs = w.data;
	w.server.account = BLAKE;
	await w.arrives(blakes(w));
	duringSave(w, () => w.arrives(alexs));
	await w.signIn();
	assert.equal(w.data.account, 'mark-of-alex');
	w.server.account = 'mark-of-alex';
	await w.close();
	await w.open();
	await w.signIn();
	await pass(HOUR);
	assert.equal(w.server.notes.size, 0);
});
