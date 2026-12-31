// What goes from the vault to 2ofMe, and when.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACME_NOTE, DANA, DANA_NOTE, HOUR, MINUTE, pass, person, said, SECOND, settle, World } from './world';

const PUT = 'PUT /obsidian/notes/dana-ortiz';

test('text goes two minutes after the last change, without the Properties', async () => {
	const w = await new World().start();
	w.app.show(w.file(DANA_NOTE));
	await w.write(DANA_NOTE, 'Moving to');
	await pass(MINUTE);
	await w.write(DANA_NOTE, 'Moving to Denver.');
	await pass(MINUTE + 30 * SECOND);
	assert.equal(w.server.count(PUT), 0);
	assert.equal(w.status, '');
	await pass(MINUTE);
	assert.equal(w.server.count(PUT), 1);
	assert.equal(w.server.notes.get('dana-ortiz'), 'Moving to Denver.');
	assert.match(w.status, /^Sent to 2ofMe at /);
});

test('text goes a few seconds after leaving the note', async () => {
	const w = await new World().start();
	w.app.show(w.file(DANA_NOTE));
	await w.write(DANA_NOTE, 'Hello');
	w.app.leave();
	await pass(5 * SECOND);
	assert.equal(w.server.notes.get('dana-ortiz'), 'Hello');
});

test('company notes, and every other note, never leave the vault', async () => {
	const w = new World();
	await w.app.vault.create('Diary.md', 'Private');
	await w.app.vault.createFolder('2ofMe');
	await w.app.vault.createFolder('2ofMe/People');
	await w.app.vault.create('2ofMe/People/Mine.md', 'Private');
	await w.start();
	await w.write(ACME_NOTE, 'Private');
	for (const path of ['Diary.md', '2ofMe/People/Mine.md']) await w.app.vault.modify(w.file(path), 'Private still');
	await w.app.vault.create('2ofMe/People/Copy.md', w.file(DANA_NOTE).content + 'Private');
	await pass(3 * HOUR);
	assert.equal(w.server.notes.size, 0);
	assert.ok(w.server.requests.every((r) => !r.body?.includes('Private')));
});

test('a note moved out of the People folder is no longer sent, and stays in 2ofMe', async () => {
	const w = await new World().start();
	await w.write(DANA_NOTE, 'First');
	await pass(MINUTE);
	await w.app.vault.rename(w.file(DANA_NOTE), 'Dana Ortiz.md');
	await w.write('Dana Ortiz.md', 'Private now');
	await pass(3 * HOUR);
	assert.equal(w.server.notes.get('dana-ortiz'), 'First');
});

test('the same text is not sent twice, nor is an update from 2ofMe', async () => {
	const w = await new World().start();
	await w.write(DANA_NOTE, 'Hello');
	await pass(MINUTE);
	w.server.people = [{ ...DANA, role: 'CEO' }];
	await pass(3 * HOUR);
	await w.write(DANA_NOTE, 'Hello');
	await pass(5 * MINUTE);
	assert.equal(w.server.count(PUT), 1);
});

test('a note emptied is deleted in 2ofMe', async () => {
	const w = await new World().start();
	await w.write(DANA_NOTE, 'Hello');
	await pass(MINUTE);
	await w.write(DANA_NOTE, '  \n');
	await pass(2 * MINUTE);
	assert.equal(w.server.notes.has('dana-ortiz'), false);
});

test('written with no connection, it goes when the connection is back', async () => {
	const w = await new World().start();
	w.server.online = false;
	w.app.show(w.file(DANA_NOTE));
	await w.write(DANA_NOTE, 'Offline');
	await pass(3 * MINUTE);
	assert.equal(w.status, 'Not sent to 2ofMe yet');
	w.server.online = true;
	await pass(2 * MINUTE);
	assert.equal(w.server.notes.get('dana-ortiz'), 'Offline');
	assert.match(w.status, /^Sent to 2ofMe/);
});

test('asked to wait, it waits that long', async () => {
	const w = await new World().start();
	w.server.next = [said(429, { error: 'Too many notes at once.' }, { 'retry-after': '300' })];
	await w.write(DANA_NOTE, 'Hello');
	await pass(4 * MINUTE);
	assert.equal(w.server.count(PUT), 1);
	await pass(2 * MINUTE);
	assert.equal(w.server.count(PUT), 2);
	assert.equal(w.server.notes.get('dana-ortiz'), 'Hello');
});

test('written just before Obsidian closes, it goes when it opens again', async () => {
	const w = await new World().start();
	await w.write(DANA_NOTE, 'Last words');
	await w.close();
	await pass(48 * HOUR);
	assert.equal(w.server.notes.size, 0);
	await w.open();
	assert.equal(w.server.notes.get('dana-ortiz'), 'Last words');
});

test('not sent before a sync, then Obsidian closes: it still goes when it opens again', async () => {
	const w = await new World().start();
	w.server.next = [];
	const answer = w.server.answer.bind(w.server);
	w.server.answer = async (r) => (r.method === 'PUT' ? said(503, {}) : answer(r));
	await w.write(DANA_NOTE, 'Not lost');
	await pass(3 * HOUR); // three syncs that work, while no note can be saved
	await w.close();
	w.server.answer = answer;
	await pass(5 * HOUR);
	await w.open();
	assert.equal(w.server.notes.get('dana-ortiz'), 'Not lost');
});

test('what is written while a note is being sent goes too', async () => {
	const w = await new World().start();
	let answer = () => {};
	w.server.next = [
		(r) => {
			w.server.notes.set('dana-ortiz', (JSON.parse(r.body ?? '') as { text: string }).text);
			return new Promise((done) => (answer = () => done(said(200, { ok: true }))));
		},
	];
	await w.write(DANA_NOTE, 'First');
	await pass(5 * SECOND);
	assert.equal(w.server.notes.get('dana-ortiz'), 'First');
	await w.write(DANA_NOTE, 'First, then more');
	await pass(10 * SECOND);
	answer();
	await settle();
	await pass(10 * SECOND);
	assert.equal(w.server.notes.get('dana-ortiz'), 'First, then more');
});

test('refused, it says so once, stays in Obsidian, and the others still go', async () => {
	const w = new World();
	w.server.people = [DANA, person('priya-shah')];
	await w.start();
	w.server.people = [person('priya-shah')];
	w.app.show(w.file(DANA_NOTE));
	await w.write(DANA_NOTE, 'Kept here');
	await w.write('2ofMe/People/Priya Shah.md', 'Hello Priya');
	await pass(3 * HOUR);
	assert.equal(w.said.filter((s) => s === 'Dana Ortiz: This person is no longer in 2ofMe.').length, 1);
	assert.equal(w.status, 'Not sent to 2ofMe');
	assert.match(w.file(DANA_NOTE).content, /Kept here$/);
	assert.equal(w.server.notes.get('priya-shah'), 'Hello Priya');
});

test('a note written on another device is sent once it arrives', async () => {
	const w = await new World().start();
	await w.close();
	await pass(HOUR);
	await w.write(DANA_NOTE, 'From my phone');
	await pass(HOUR);
	await w.open();
	assert.equal(w.server.notes.get('dana-ortiz'), 'From my phone');
});

test('signed out, nothing goes, and what was written goes after signing in again', async () => {
	const w = await new World().start();
	w.server.access = 'ended';
	w.server.refresh = 'ended';
	await w.write(DANA_NOTE, 'While signed out');
	await pass(2 * HOUR);
	assert.equal(w.server.notes.size, 0);
	assert.equal(w.status, 'Sign in to 2ofMe again');
	await w.signIn();
	await pass(MINUTE);
	assert.equal(w.server.notes.get('dana-ortiz'), 'While signed out');
	assert.equal(w.status, '');
});

test('turned off, the plugin does nothing more', async () => {
	const w = await new World().start();
	await w.write(DANA_NOTE, 'Hello');
	await w.close();
	w.server.asked = [];
	await w.write(DANA_NOTE, 'Hello again');
	await pass(5 * HOUR);
	assert.deepEqual(w.server.asked, []);
});

test('nothing is sent before Create notes is pressed', async () => {
	const w = await new World().start();
	await w.arrives({ madeFor: 0 });
	await w.write(DANA_NOTE, 'Hello');
	await pass(3 * HOUR);
	assert.equal(w.server.notes.size, 0);
});

test('with the end of the Properties missing, nothing is sent', async () => {
	const w = await new World().start();
	const file = w.file(DANA_NOTE);
	await w.app.vault.modify(file, file.content.replace(/---\n$/, 'Salary: private\n\nHello'));
	await pass(3 * HOUR);
	assert.equal(w.server.notes.size, 0);
});

test('the text is sent as it is written, but for blank lines around it', async () => {
	const w = await new World().start();
	await w.write(DANA_NOTE, '\n  \n    code first\n\nThen  \nmore\n\n');
	await pass(MINUTE);
	assert.equal(w.server.notes.get('dana-ortiz'), '    code first\n\nThen  \nmore');
});

test('the answer to a send is lost, and the text is put back as before: 2ofMe ends with what the note says', async () => {
	const w = await new World().start();
	await w.write(DANA_NOTE, 'A');
	await pass(MINUTE);
	w.server.next = [
		() => {
			w.server.notes.set('dana-ortiz', 'B');
			return Promise.reject(new Error('timeout'));
		},
	];
	await w.write(DANA_NOTE, 'B');
	await pass(5 * SECOND);
	await w.write(DANA_NOTE, 'A');
	await pass(5 * MINUTE);
	assert.equal(w.server.notes.get('dana-ortiz'), 'A');
});

test('written on a phone and brought later with its old date, it still goes', async () => {
	const w = await new World().start();
	const written = Date.now();
	await pass(5 * HOUR); // the laptop goes on syncing
	await w.close();
	const file = w.file(DANA_NOTE);
	await w.write(DANA_NOTE, 'From my phone');
	file.stat.mtime = written;
	await pass(HOUR);
	await w.open();
	assert.equal(w.server.notes.get('dana-ortiz'), 'From my phone');
});

test('one note that cannot be read holds back none of the others', async () => {
	const w = new World();
	w.server.people = [DANA, person('priya-shah')];
	await w.start();
	const read = w.app.vault.read.bind(w.app.vault);
	let away = true;
	w.app.vault.read = (file) => (away && file.path === DANA_NOTE ? Promise.reject(new Error('still in iCloud')) : read(file));
	await w.write(DANA_NOTE, 'Hello Dana');
	await w.write('2ofMe/People/Priya Shah.md', 'Hello Priya');
	await pass(MINUTE);
	assert.equal(w.server.notes.get('priya-shah'), 'Hello Priya');
	away = false;
	await pass(HOUR);
	assert.equal(w.server.notes.get('dana-ortiz'), 'Hello Dana');
});

test('asked to wait, it waits for the other notes too', async () => {
	const w = new World();
	w.server.people = [DANA, person('priya-shah')];
	await w.start();
	w.server.next = [said(429, {}, { 'Retry-After': '300' })];
	await w.write(DANA_NOTE, 'Hello');
	await pass(5 * SECOND);
	await w.write('2ofMe/People/Priya Shah.md', 'Hello');
	await pass(4 * MINUTE);
	assert.equal(w.server.asked.length, 1);
	await pass(2 * MINUTE);
	assert.equal(w.server.notes.size, 2);
});

test('refused because the person was not in 2ofMe, it goes when they are again', async () => {
	const w = await new World().start();
	w.server.people = [];
	await w.write(DANA_NOTE, 'Hello');
	await pass(MINUTE);
	assert.equal(w.server.notes.size, 0);
	w.server.people = [DANA];
	await pass(HOUR);
	assert.equal(w.server.notes.get('dana-ortiz'), 'Hello');
});

test('Sync now sends what was just written, and says when something did not go', async () => {
	const w = await new World().start();
	w.app.show(w.file(DANA_NOTE));
	await w.write(DANA_NOTE, 'Just now');
	await w.sync();
	assert.equal(w.server.notes.get('dana-ortiz'), 'Just now');
	assert.equal(w.said.at(-1), 'Your notes are up to date.');
	const answer = w.server.answer.bind(w.server);
	w.server.answer = async (r) => (r.method === 'PUT' ? said(503, {}) : answer(r));
	await w.write(DANA_NOTE, 'Later');
	await w.sync();
	assert.match(w.said.at(-1) ?? '', /haven’t gone to 2ofMe yet/);
	assert.match((await w.settings()).row('Sync now').desc, /^1 note hasn’t gone/);
});

test('a note whose id was changed while Obsidian is open is not sent as theirs', async () => {
	for (const id of ['someone-else', '']) {
		const w = await new World().start();
		const file = w.file(DANA_NOTE);
		await w.app.vault.modify(file, file.content.replace(/2ofMe ID: .*\n/, id && `2ofMe ID: ${id}\n`) + 'Private');
		await pass(MINUTE);
		assert.equal(w.server.notes.size, 0);
	}
});

test("another device's settings during a send, and a lost answer: 2ofMe ends with the note as it is", async () => {
	const w = await new World().start();
	await w.write(DANA_NOTE, 'A');
	await pass(MINUTE);
	const older = w.data;
	w.server.next = [
		async (r) => {
			w.server.notes.set('dana-ortiz', (JSON.parse(r.body ?? '{}') as { text: string }).text);
			await w.arrives(older);
			throw new Error('net::ERR_CONNECTION_RESET');
		},
	];
	await w.write(DANA_NOTE, 'B');
	await pass(5 * SECOND);
	await w.write(DANA_NOTE, 'A');
	await pass(5 * MINUTE);
	assert.equal(w.server.notes.get('dana-ortiz'), 'A');
});

test('changed with the same date: Sync now finds it', async () => {
	const w = await new World().start();
	await w.write(DANA_NOTE, 'Hello');
	await pass(MINUTE);
	await w.close();
	const file = w.file(DANA_NOTE);
	file.content = file.content.replace('Hello', 'Howdy'); // as long as before, too
	await w.open();
	await w.sync();
	assert.equal(w.server.notes.get('dana-ortiz'), 'Howdy');
});

test('Sync now names the notes 2ofMe did not take, and says when a delete is still to go', async () => {
	const w = await new World().start();
	await w.write(DANA_NOTE, 'Hello');
	await w.sync();
	assert.equal(w.said.at(-1), 'Your notes are up to date.');
	await w.write(DANA_NOTE, '');
	await w.sync();
	assert.match(w.said.at(-1) ?? '', /haven’t gone to 2ofMe yet/);
	await pass(MINUTE);
	w.server.next = [];
	const real = w.server.answer.bind(w.server);
	w.server.answer = async (r) => (r.method === 'PUT' ? said(400, { error: 'This note is too long.' }) : real(r));
	await w.write(DANA_NOTE, 'Too long');
	await w.sync();
	await w.sync();
	assert.equal(w.said.at(-1), 'Not sent to 2ofMe: Dana Ortiz.');
});

test('no room left on the device: notes still go, and syncs still run', async () => {
	const w = await new World().start();
	w.app.saveLocalStorage = () => {
		throw new Error('QuotaExceededError');
	};
	await w.write(DANA_NOTE, 'Hello');
	await pass(MINUTE);
	assert.equal(w.server.notes.get('dana-ortiz'), 'Hello');
	w.server.people = [{ ...DANA, role: 'CEO' }];
	await pass(2 * HOUR);
	assert.equal(w.properties(DANA_NOTE).Job, 'CEO');
	await w.close();
});

test('turned off while a note is being read, nothing goes', async () => {
	const w = await new World().start();
	const read = w.app.vault.read.bind(w.app.vault);
	w.app.vault.read = async (file) => {
		const content = await read(file);
		await w.close();
		return content;
	};
	await w.write(DANA_NOTE, 'Hello');
	await pass(5 * MINUTE);
	assert.equal(w.server.asked.some((r) => r.startsWith('PUT')), false);
	w.app.vault.read = read;
	await w.open();
	await pass(MINUTE);
	assert.equal(w.server.notes.get('dana-ortiz'), 'Hello');
});

test('refused while the person was hidden, and not listed now: Sync now tries again', async () => {
	const w = await new World().start();
	w.server.people = [];
	await w.write(DANA_NOTE, 'Hello');
	await pass(MINUTE);
	assert.equal(w.server.notes.size, 0);
	const real = w.server.answer.bind(w.server);
	w.server.answer = async (r) => {
		w.server.people = r.method === 'PUT' ? [DANA] : []; // in 2ofMe, but less close than the level picked
		return real(r);
	};
	await w.sync();
	assert.equal(w.server.notes.get('dana-ortiz'), 'Hello');
});
