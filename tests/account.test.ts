// Signing in, whose vault it is, and where the keys are.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Platform } from './fake-obsidian';
import { DANA_NOTE, HOUR, MINUTE, pass, said, SECOND, settle, World } from './world';

const OTHER = /belong to another 2ofMe account/;

test('signs in from the browser, and only with what this device asked for', async () => {
	const w = await new World().open();
	await w.plugin.connect();
	const back = w.server.allow(w.browser[0] ?? '');
	w.inObsidian.protocol({ ...back, state: 'made-up' });
	await settle();
	assert.equal(w.plugin.api.connected, false);
	w.inObsidian.protocol(back);
	await settle();
	assert.equal(w.plugin.api.connected, true);
	assert.equal(w.said.at(-1), 'Connected to 2ofMe.');
});

test('a link that opens Obsidian out of nowhere signs nobody in', async () => {
	const w = await new World().open();
	w.inObsidian.protocol({ code: 'theirs', state: 'theirs' });
	w.inObsidian.protocol({});
	await settle();
	assert.deepEqual(w.server.asked, []);
	assert.equal(w.plugin.api.connected, false);
});

test('the same link twice signs in once, and one older than half an hour not at all', async () => {
	const w = await new World().open();
	await w.plugin.connect();
	const back = w.server.allow(w.browser[0] ?? '');
	await pass(31 * MINUTE);
	w.inObsidian.protocol(back);
	await settle();
	assert.equal(w.plugin.api.connected, false);
	await w.signIn();
	w.inObsidian.protocol(back);
	await settle();
	assert.equal(w.server.count('POST /token'), 1);
});

test('the keys, and contact details, never go in data.json, which travels with the vault', async () => {
	const w = await new World().start();
	await w.write(DANA_NOTE, 'A secret plan');
	await pass(MINUTE);
	const kept = w.app.dataJson ?? '';
	for (const secret of [w.server.access, w.server.refresh, 'dana@acme.example', '555 0100', 'linkedin', 'A secret plan']) {
		assert.equal(kept.includes(secret), false, secret);
	}
	assert.ok([...w.app.secrets.values()].join().includes(w.server.refresh));
});

test('another account cannot take a vault that has notes: its keys are given back, nothing is read or sent', async () => {
	const w = await new World().start();
	await w.write(DANA_NOTE, "Alex's words");
	await w.plugin.disconnect();
	w.server.account = 'mark-of-blake';
	w.server.requests = [];
	await w.signIn();
	await pass(3 * HOUR);
	assert.match(w.said.at(-1) ?? '', OTHER);
	assert.equal(w.plugin.api.connected, false);
	assert.ok(w.server.ended.has(w.server.refresh));
	assert.ok(w.server.requests.every((r) => !r.url.includes('/obsidian/')));
	assert.equal(w.data.account, 'mark-of-alex');
});

test("a vault that came from someone else's device is left alone: nothing is asked or sent", async () => {
	const w = await new World().start();
	await w.write(DANA_NOTE, "Alex's words");
	await w.arrives({ account: 'mark-of-blake' });
	const { content } = w.file(DANA_NOTE);
	w.server.requests = [];
	await pass(3 * HOUR);
	assert.deepEqual(w.server.requests, []);
	assert.equal(w.file(DANA_NOTE).content, content);
	assert.equal(w.plugin.api.connected, false);
	assert.equal(w.status, 'Sign in to 2ofMe again');
});

test('every request says whose vault it is', async () => {
	const w = await new World().start();
	await w.write(DANA_NOTE, 'Hello');
	await pass(MINUTE);
	const asked = w.server.requests.filter((r) => r.url.includes('/obsidian/'));
	assert.ok(asked.length >= 3);
	assert.ok(asked.every((r) => r.headers['X-2ofMe-Account'] === 'mark-of-alex'));
});

test('before any note is made, another account can connect', async () => {
	const w = await new World().open();
	await w.signIn();
	await w.plugin.disconnect();
	w.server.account = 'mark-of-blake';
	await w.signIn();
	assert.equal(w.plugin.api.connected, true);
	assert.equal(w.data.account, 'mark-of-blake');
});

test('disconnecting ends the sign-in on 2ofMe, and forgets the keys with no connection too', async () => {
	const w = await new World().start();
	const { refresh } = w.server;
	await w.plugin.disconnect();
	assert.ok(w.server.ended.has(refresh));
	await w.signIn();
	w.server.online = false;
	await w.plugin.disconnect();
	assert.equal([...w.app.secrets.values()].join(''), '');
});

test('the keys are renewed once when many requests need it, and nobody is signed out', async () => {
	const w = await new World().start();
	await pass(5 * HOUR);
	assert.equal(w.plugin.api.connected, true);
	assert.equal(w.server.count('POST /token'), 5);
});

test('no connection when the keys need renewing does not sign out', async () => {
	const w = await new World().start();
	w.server.online = false;
	await pass(3 * HOUR);
	assert.equal(w.plugin.api.connected, true);
	w.server.online = true;
	await pass(HOUR);
	assert.equal(w.plugin.api.connected, true);
});

test('refused even with new keys, it asks to sign in again', async () => {
	const w = await new World().start();
	const answer = w.server.answer.bind(w.server);
	w.server.answer = async (r) => (r.url.includes('/obsidian/') ? said(401, {}) : answer(r));
	await pass(HOUR);
	assert.equal(w.plugin.api.connected, false);
	assert.equal(w.status, 'Sign in to 2ofMe again');
});

test('a server named in the vault is not used: only a build can name one', async () => {
	const w = await new World().start();
	await w.arrives({ server: 'https://elsewhere.example' } as object);
	await w.plugin.connect();
	await w.write(DANA_NOTE, 'Hello');
	await pass(HOUR);
	assert.ok(w.server.requests.length > 5);
	assert.ok([...w.server.requests.map((r) => r.url), ...w.browser].every((url) => url.startsWith('https://app.get2ofme.com/')));
});

test('disconnected while the keys are being renewed, it stays disconnected, and the new keys are given back', async () => {
	const w = await new World().start();
	await pass(59 * MINUTE + 30_000);
	let answer = () => {};
	const real = w.server.answer.bind(w.server);
	w.server.answer = async (r) => {
		const said = await real(r);
		if (r.url.endsWith('/token')) await new Promise<void>((done) => (answer = done));
		return said;
	};
	void w.plugin.syncNow();
	await settle();
	w.server.answer = real;
	const { refresh } = w.server;
	await w.plugin.disconnect();
	answer();
	await settle();
	assert.equal(w.plugin.api.connected, false);
	assert.equal([...w.app.secrets.values()].join(''), '');
	assert.ok(w.server.ended.has(refresh));
});

test('on a phone, which has no status bar, a sign-in that ended is said once', async () => {
	const w = await new World().start();
	Platform.isMobile = true;
	w.server.access = 'ended';
	w.server.refresh = 'ended';
	await pass(5 * HOUR);
	assert.equal(w.said.filter((s) => s.startsWith('Sign in to 2ofMe again')).length, 1);
	assert.ok((await w.settings()).row('Sign in to 2ofMe again'));
});

test('disconnected while the browser is open, or while the keys are on their way: it stays disconnected', async () => {
	for (const when of ['browser', 'keys']) {
		const w = await new World().start();
		await w.plugin.connect();
		const back = w.server.allow(w.browser.at(-1) ?? '');
		if (when === 'browser') await w.plugin.disconnect();
		else
			w.server.next = [
				async () => {
					await w.plugin.disconnect();
					return null;
				},
			];
		w.inObsidian.protocol(back);
		await settle();
		assert.equal(w.plugin.api.connected, false, when);
	}
});

test('a sign-in that cannot be written down connects nothing, and another account can still come', async () => {
	const w = await new World().open();
	const save = w.inObsidian.saveData.bind(w.inObsidian);
	w.inObsidian.saveData = () => Promise.reject(new Error('disk full'));
	await w.signIn();
	assert.equal(w.plugin.api.connected, false);
	assert.equal(w.app.secrets.size, 0);
	w.inObsidian.saveData = save;
	w.server.account = 'mark-of-blake';
	await w.signIn();
	assert.equal(w.data.account, 'mark-of-blake');
});

test('turned off while the keys are being renewed: still signed in when it is on again', async () => {
	const w = await new World().start();
	await pass(2 * HOUR);
	w.server.next = [
		async () => {
			await w.close();
			return null;
		},
	];
	w.server.access = 'expired';
	await w.write(DANA_NOTE, 'Hello');
	await pass(5 * SECOND);
	w.server.next = [];
	await w.open();
	await pass(MINUTE);
	assert.equal(w.plugin.api.connected, true);
	assert.equal(w.server.notes.get('dana-ortiz'), 'Hello');
});
