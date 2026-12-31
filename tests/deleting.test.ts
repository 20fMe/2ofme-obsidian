// Obsidian is the source: a note deleted there is deleted in 2ofMe. So a delete that wasn't meant must never go.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACME_NOTE, crowd, DANA_NOTE, HOUR, MINUTE, pass, said, SECOND, settle, World } from './world';

/** Everyone has a note with something in it, and 2ofMe has it. */
async function written(count: number): Promise<World> {
	const w = new World();
	w.server.people = crowd(count);
	w.server.companies = [];
	await w.start();
	for (const path of w.paths()) await w.write(path, `About ${path}`);
	await pass(MINUTE);
	assert.equal(w.server.notes.size, count);
	return w;
}

async function one(): Promise<World> {
	const w = await new World().start();
	await w.write(DANA_NOTE, 'Hello');
	await pass(MINUTE);
	assert.equal(w.server.notes.get('dana-ortiz'), 'Hello');
	return w;
}

test('one note deleted is deleted in 2ofMe, without a question', async () => {
	const w = await one();
	await w.delete(DANA_NOTE);
	await pass(15 * SECOND);
	assert.equal(w.server.notes.size, 0);
	assert.equal(w.windows.length, 0);
});

test('10 at once go without a question', async () => {
	const w = await written(10);
	await w.delete('2ofMe/People');
	await pass(15 * SECOND);
	assert.equal(w.windows.length, 0);
	assert.equal(w.server.notes.size, 0);
});

test('11 at once: it asks, and nothing goes before the answer', async () => {
	const w = await written(11);
	await w.delete('2ofMe/People');
	await pass(3 * HOUR);
	assert.equal(w.windows.length, 1);
	assert.equal(w.windows[0]?.title, 'Also delete these 11 notes from 2ofMe?');
	assert.equal(w.server.notes.size, 11);
	w.windows[0]?.contentEl.button('Delete from 2ofMe').click();
	await pass(15 * SECOND);
	assert.equal(w.server.notes.size, 0);
});

for (const how of ['Keep them in 2ofMe', 'the window closed']) {
	test(`11 at once, then ${how}: nothing goes, then or later`, async () => {
		const w = await written(11);
		await w.delete('2ofMe/People');
		await pass(15 * SECOND);
		if (how === 'the window closed') w.windows[0]?.close();
		else w.windows[0]?.contentEl.button(how).click();
		await pass(3 * HOUR);
		await w.close();
		await w.open();
		await pass(3 * HOUR);
		assert.equal(w.server.notes.size, 11);
		assert.equal(w.server.asked.some((a) => a.startsWith('DELETE')), false);
	});
}

test('a note put back while it asks is kept', async () => {
	const w = await written(11);
	const { content } = w.file('2ofMe/People/Person 001.md');
	await w.delete('2ofMe/People');
	await pass(15 * SECOND);
	await w.app.vault.createFolder('2ofMe/People');
	await w.app.vault.create('2ofMe/People/Person 001.md', content);
	w.windows[0]?.contentEl.button('Delete from 2ofMe').click();
	await pass(15 * SECOND);
	assert.deepEqual([...w.server.notes.keys()], ['person-001']);
});

test('notes deleted one after the other, quickly, count together', async () => {
	const w = await written(12);
	for (const path of w.paths()) {
		await w.delete(path);
		await pass(SECOND);
	}
	await pass(15 * SECOND);
	assert.equal(w.windows.length, 1);
	assert.equal(w.server.notes.size, 12);
});

test('a note moved by another program (gone, then back under another name) is not deleted', async () => {
	const w = await one();
	const { content } = w.file(DANA_NOTE);
	await w.delete(DANA_NOTE);
	await w.app.vault.create('2ofMe/People/Dana.md', content);
	await pass(HOUR);
	assert.equal(w.server.asked.some((r) => r.startsWith('DELETE')), false);
	assert.equal(w.server.notes.get('dana-ortiz'), 'Hello');
	await w.write('2ofMe/People/Dana.md', 'Hello again');
	await pass(MINUTE);
	assert.equal(w.server.notes.get('dana-ortiz'), 'Hello again');
});

test('notes that are simply missing when Obsidian opens delete nothing, and are not made again', async () => {
	const w = await written(12);
	await w.close();
	await w.delete('2ofMe/People');
	await w.open();
	await pass(3 * HOUR);
	assert.equal(w.server.notes.size, 12);
	assert.deepEqual(w.paths(), []);
});

test('deleted with no connection, it goes when the connection is back, after a restart too', async () => {
	const w = await one();
	w.server.online = false;
	await w.delete(DANA_NOTE);
	await pass(5 * MINUTE);
	assert.equal(w.server.notes.size, 1);
	await w.close();
	w.server.online = true;
	await w.open();
	await pass(MINUTE);
	assert.equal(w.server.notes.size, 0);
	assert.deepEqual(w.device.toDelete, []);
});

test('deleted while its text is being sent, it still goes from 2ofMe', async () => {
	const w = await new World().start();
	let answer = () => {};
	w.server.next = [
		() => {
			w.server.notes.set('dana-ortiz', 'Hello');
			return new Promise((done) => (answer = () => done(said(200, { ok: true }))));
		},
	];
	await w.write(DANA_NOTE, 'Hello');
	await pass(15 * SECOND);
	await w.delete(DANA_NOTE);
	await pass(15 * SECOND);
	answer();
	await settle();
	await pass(MINUTE);
	assert.equal(w.server.notes.size, 0);
});

test('deleted while another note is being sent, it does not wait for the next hour', async () => {
	const w = await written(2);
	let answer = () => {};
	w.server.next = [() => new Promise((done) => (answer = () => done(said(200, { ok: true }))))];
	await w.write('2ofMe/People/Person 001.md', 'More');
	await pass(15 * SECOND);
	await w.delete('2ofMe/People/Person 002.md');
	await pass(15 * SECOND);
	answer();
	await pass(MINUTE);
	assert.equal(w.server.notes.has('person-002'), false);
});

test('a note deleted, then made again with new text: the new text stays', async () => {
	const w = await one();
	w.server.online = false;
	await w.delete(DANA_NOTE);
	await pass(15 * SECOND);
	w.server.online = true;
	await w.plugin.makeNotes();
	await w.write(DANA_NOTE, 'New');
	await pass(5 * MINUTE);
	assert.equal(w.server.notes.get('dana-ortiz'), 'New');
});

test('a note with nothing sent, or a company note, asks 2ofMe for nothing', async () => {
	const w = await new World().start();
	await w.delete(DANA_NOTE);
	await w.delete(ACME_NOTE);
	await pass(MINUTE);
	assert.deepEqual(w.server.asked, []);
});

test('a deleted note put back later, as it was, is in 2ofMe again', async () => {
	const w = await one();
	const file = w.file(DANA_NOTE);
	const { content, stat } = file;
	await w.delete(DANA_NOTE);
	await pass(HOUR * 5);
	assert.equal(w.server.notes.size, 0);
	const back = await w.app.vault.create(DANA_NOTE, content);
	back.stat = stat; // from the trash, with the day it was written
	await pass(HOUR);
	assert.equal(w.server.notes.get('dana-ortiz'), 'Hello');
});

test('11 notes emptied at once ask too, and kept, they are not asked about again', async () => {
	const w = await written(11);
	for (const path of w.paths()) await w.write(path, '');
	await pass(HOUR);
	assert.equal(w.windows.length, 1);
	assert.equal(w.server.notes.size, 11);
	w.windows[0]?.contentEl.button('Keep them in 2ofMe').click();
	w.server.people = w.server.people.map((p) => ({ ...p, role: 'CEO' }));
	await pass(5 * HOUR);
	assert.equal(w.windows.length, 1);
	assert.equal(w.server.notes.size, 11);
});

test('a note moved by a slow program is not deleted', async () => {
	const w = await one();
	const { content } = w.file(DANA_NOTE);
	await w.delete(DANA_NOTE);
	await pass(6 * SECOND);
	await w.app.vault.create('2ofMe/People/Dana.md', content);
	await pass(HOUR);
	assert.equal(w.server.asked.some((r) => r.startsWith('DELETE')), false);
});

test('a note deleted where the person moved it, out of the People folder, stays in 2ofMe', async () => {
	const w = await one();
	await w.app.vault.rename(w.file(DANA_NOTE), 'Dana.md');
	await w.delete('Dana.md');
	await pass(3 * HOUR);
	assert.equal(w.server.notes.size, 1);
});

test('deleted just before Obsidian closes, it goes when it opens again', async () => {
	const w = await one();
	await w.delete(DANA_NOTE);
	await w.close();
	await pass(HOUR);
	assert.equal(w.server.notes.size, 1);
	await w.open();
	await pass(MINUTE);
	assert.equal(w.server.notes.size, 0);
});

test('Obsidian closed before the answer: it asks again', async () => {
	const w = await written(11);
	await w.delete('2ofMe/People');
	await pass(MINUTE);
	await w.close();
	await w.open();
	await pass(MINUTE);
	assert.equal(w.windows.length, 2);
	assert.equal(w.server.notes.size, 11);
	w.windows[1]?.contentEl.button('Delete from 2ofMe').click();
	await pass(MINUTE);
	assert.equal(w.server.notes.size, 0);
});

test('the plugin turned off right after a delete does nothing more', async () => {
	const w = await one();
	await w.delete(DANA_NOTE);
	w.server.asked = [];
	const kept = w.app.dataJson;
	await w.close();
	await pass(5 * HOUR);
	assert.deepEqual(w.server.asked, []);
	assert.equal(w.app.dataJson, kept);
});

test('deleted with no connection, then put back: it is never deleted in 2ofMe', async () => {
	const w = await one();
	const { content } = w.file(DANA_NOTE);
	w.server.online = false;
	await w.delete(DANA_NOTE);
	await pass(20 * SECOND);
	assert.deepEqual(w.device.toDelete, ['dana-ortiz']);
	await w.app.vault.create(DANA_NOTE, content);
	w.server.asked = [];
	w.server.online = true;
	await pass(2 * HOUR);
	assert.equal(w.server.asked.some((r) => r.startsWith('DELETE')), false);
	assert.equal(w.server.notes.get('dana-ortiz'), 'Hello');
});

test('the answer to the first send is lost, then the note is deleted: it goes from 2ofMe', async () => {
	const w = await new World().start();
	w.server.next = [
		() => {
			w.server.notes.set('dana-ortiz', 'Hello');
			return Promise.reject(new Error('timeout'));
		},
	];
	await w.write(DANA_NOTE, 'Hello');
	await pass(5 * SECOND);
	await w.delete(DANA_NOTE);
	await pass(5 * MINUTE);
	assert.equal(w.server.notes.size, 0);
});

test("another device's older settings neither lose a delete, nor do one again", async () => {
	const w = await one();
	const older = w.data;
	w.server.online = false;
	await w.delete(DANA_NOTE);
	await pass(20 * SECOND);
	await w.arrives(older);
	w.server.online = true;
	await pass(HOUR);
	assert.equal(w.server.notes.size, 0);
	assert.deepEqual(w.device.toDelete, []);
});

test('put back at the very moment the delete would go: it is kept', async () => {
	const w = await one();
	const { content } = w.file(DANA_NOTE);
	w.server.online = false;
	await w.delete(DANA_NOTE);
	await pass(20 * SECOND);
	w.server.asked = [];
	w.server.online = true;
	await w.app.vault.create(DANA_NOTE, content);
	await w.plugin.syncNow();
	assert.equal(w.server.asked.some((r) => r.startsWith('DELETE')), false);

	w.server.online = false;
	await w.delete(DANA_NOTE);
	await pass(20 * SECOND);
	w.server.asked = [];
	w.server.online = true;
	await w.app.vault.create(DANA_NOTE, content);
	await (w.plugin as unknown as { sendWaiting(): Promise<void> }).sendWaiting(); // before anything looked for it
	assert.equal(w.server.asked.some((r) => r.startsWith('DELETE')), false);
});
