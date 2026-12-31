// Obsidian is the source: a note deleted there is deleted in 2ofMe. So a delete that wasn't meant must never go.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACME_NOTE, crowd, DANA, DANA_NOTE, HOUR, MINUTE, pass, person, said, SECOND, settle, World } from './world';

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
	await pass(65 * SECOND);
	assert.equal(w.server.notes.size, 0);
	assert.equal(w.windows.length, 0);
});

test('10 at once go without a question', async () => {
	const w = await written(10);
	await w.delete('2ofMe/People');
	await pass(65 * SECOND);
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
	await pass(65 * SECOND);
	assert.equal(w.server.notes.size, 0);
});

for (const how of ['Keep them in 2ofMe', 'the window closed']) {
	test(`11 at once, then ${how}: nothing goes, then or later`, async () => {
		const w = await written(11);
		await w.delete('2ofMe/People');
		await pass(65 * SECOND);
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
	await pass(65 * SECOND);
	await w.app.vault.createFolder('2ofMe/People');
	await w.app.vault.create('2ofMe/People/Person 001.md', content);
	w.windows[0]?.contentEl.button('Delete from 2ofMe').click();
	await pass(65 * SECOND);
	assert.deepEqual([...w.server.notes.keys()], ['person-001']);
});

test('notes deleted one after the other, quickly, count together', async () => {
	const w = await written(12);
	for (const path of w.paths()) {
		await w.delete(path);
		await pass(SECOND);
	}
	await pass(65 * SECOND);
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
	assert.deepEqual(w.device.toDelete, {});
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
	await pass(65 * SECOND);
	await w.delete(DANA_NOTE);
	await pass(65 * SECOND);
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
	await pass(65 * SECOND);
	await w.delete('2ofMe/People/Person 002.md');
	await pass(65 * SECOND);
	answer();
	await pass(MINUTE);
	assert.equal(w.server.notes.has('person-002'), false);
});

test('a note deleted, then made again with new text: the new text stays', async () => {
	const w = await one();
	w.server.online = false;
	await w.delete(DANA_NOTE);
	await pass(65 * SECOND);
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
	await w.close();
	const kept = w.app.dataJson;
	await pass(5 * HOUR);
	assert.deepEqual(w.server.asked, []);
	assert.equal(w.app.dataJson, kept);
});

test('deleted with no connection, then put back: it is never deleted in 2ofMe', async () => {
	const w = await one();
	const { content } = w.file(DANA_NOTE);
	w.server.online = false;
	await w.delete(DANA_NOTE);
	await pass(65 * SECOND);
	assert.deepEqual(w.device.toDelete, { 'dana-ortiz': 'deleted' });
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
	await pass(65 * SECOND);
	await w.arrives(older);
	w.server.online = true;
	await pass(HOUR);
	assert.equal(w.server.notes.size, 0);
	assert.deepEqual(w.device.toDelete, {});
});

test('put back at the very moment the delete would go: it is kept', async () => {
	const w = await one();
	const { content } = w.file(DANA_NOTE);
	w.server.online = false;
	await w.delete(DANA_NOTE);
	await pass(65 * SECOND);
	w.server.asked = [];
	w.server.online = true;
	await w.app.vault.create(DANA_NOTE, content);
	await w.plugin.syncNow();
	assert.equal(w.server.asked.some((r) => r.startsWith('DELETE')), false);

	w.server.online = false;
	await w.delete(DANA_NOTE);
	await pass(65 * SECOND);
	w.server.asked = [];
	w.server.online = true;
	await w.app.vault.create(DANA_NOTE, content);
	await (w.plugin as unknown as { sendWaiting(): Promise<void> }).sendWaiting(); // before anything looked for it
	assert.equal(w.server.asked.some((r) => r.startsWith('DELETE')), false);
});

const deletes = (w: World) => w.server.asked.filter((r) => r.startsWith('DELETE')).length;

test('its id taken out, or another file put in its place, then deleted: 2ofMe keeps the note', async () => {
	for (const content of ['Hello', '---\n2ofMe ID: priya-shah\n---\nHers', '---\nJob: Mine\n---\nMine']) {
		const w = await one();
		await w.app.vault.modify(w.file(DANA_NOTE), content);
		await w.delete(DANA_NOTE);
		await pass(5 * MINUTE);
		assert.equal(deletes(w), 0, content);
	}
});

test('emptied with no connection, then moved out of the folder or given back its text: 2ofMe keeps the note', async () => {
	for (const then of ['moved', 'its id taken out']) {
		const w = await one();
		w.server.online = false;
		await w.write(DANA_NOTE, '');
		await pass(2 * MINUTE);
		assert.deepEqual(w.device.toDelete, { 'dana-ortiz': 'emptied' });
		if (then === 'moved') await w.app.vault.rename(w.file(DANA_NOTE), 'Dana.md');
		else await w.app.vault.modify(w.file(DANA_NOTE), 'Mine now');
		w.server.online = true;
		w.server.asked = [];
		await pass(HOUR);
		assert.equal(deletes(w), 0, then);
	}
});

test('moved out of the folder by another program: it is in the vault, so not deleted', async () => {
	const w = await one();
	const { content } = w.file(DANA_NOTE);
	await w.delete(DANA_NOTE);
	await w.app.vault.create('Dana elsewhere.md', content);
	await pass(HOUR);
	assert.equal(deletes(w), 0);
});

test('emptied while waiting to be deleted, then deleted: it still goes', async () => {
	const w = await one();
	w.server.online = false;
	await w.write(DANA_NOTE, '');
	await pass(MINUTE);
	await w.delete(DANA_NOTE);
	w.server.online = true;
	await pass(HOUR);
	assert.equal(w.server.notes.size, 0);
});

test('11 written with no connection, then emptied: they are asked about together, even when 2ofMe asks to wait', async () => {
	const w = new World();
	w.server.people = [...crowd(11), person('zoe-late')];
	await w.start();
	const notes = w.paths().filter((p) => p.includes('Person'));
	for (const path of notes) await w.write(path, 'Hello');
	await pass(MINUTE);
	w.server.online = false;
	await w.write('2ofMe/People/Zoe Late.md', 'Hello');
	for (const path of notes) await w.write(path, 'Hello again');
	await pass(MINUTE);
	for (const path of notes) await w.write(path, '');
	w.server.online = true;
	w.server.next = [said(429, {}, { 'retry-after': '60' })];
	await pass(5 * MINUTE);
	assert.equal(w.windows.length, 1);
	assert.equal(deletes(w), 0);
});

test('put back under another name just before the delete would go, or while it is on its way: 2ofMe ends with the text', async () => {
	const w = await one();
	const { content } = w.file(DANA_NOTE);
	w.server.online = false;
	await w.delete(DANA_NOTE);
	await pass(65 * SECOND);
	w.server.online = true;
	w.server.asked = [];
	await w.app.vault.create('2ofMe/People/Dana again.md', content);
	await (w.plugin as unknown as { sendWaiting(): Promise<void> }).sendWaiting();
	assert.equal(deletes(w), 0);
	await pass(MINUTE);

	await w.delete('2ofMe/People/Dana again.md');
	w.server.next = [
		async () => {
			await w.app.vault.create(DANA_NOTE, content);
			await w.plugin.notes.find();
			return null;
		},
	];
	await pass(5 * MINUTE);
	assert.equal(deletes(w), 1);
	assert.equal(w.server.notes.get('dana-ortiz'), 'Hello');
});

test('a delete whose answer is lost, then the note put back: the text is sent again', async () => {
	const w = await one();
	const { content } = w.file(DANA_NOTE);
	w.server.next = [
		(r) => {
			w.server.notes.delete(r.url.split('/').pop() ?? '');
			throw new Error('net::ERR_CONNECTION_RESET');
		},
	];
	await w.delete(DANA_NOTE);
	await pass(65 * SECOND);
	await w.app.vault.create(DANA_NOTE, content);
	await pass(5 * MINUTE);
	assert.equal(w.server.notes.get('dana-ortiz'), 'Hello');
});

test('deleted on a device that has not sent it itself: it still goes', async () => {
	const w = await one();
	await w.close();
	w.app.local.set('2ofme', JSON.stringify({ account: w.data.account, signedIn: true }));
	w.server.online = false;
	await w.open();
	await w.delete(DANA_NOTE);
	w.server.online = true;
	await pass(HOUR);
	assert.equal(w.server.notes.size, 0);
});

test('a copy of a note is the person\'s own, and stays so when the note is deleted', async () => {
	const w = await one();
	await w.app.vault.create('2ofMe/People/Dana private.md', w.file(DANA_NOTE).content + ' and private words');
	await pass(MINUTE);
	await w.delete(DANA_NOTE);
	await pass(HOUR);
	assert.equal(w.server.notes.size, 0);
	assert.equal(w.server.requests.some((r) => r.body?.includes('private words')), false);
});

test('an emptied note that cannot be read does not hold back the other deletes', async () => {
	const w = new World();
	w.server.people = [DANA, person('priya-shah')];
	await w.start();
	const PRIYA = '2ofMe/People/Priya Shah.md';
	for (const path of [DANA_NOTE, PRIYA]) await w.write(path, 'Hello');
	await pass(MINUTE);
	for (const path of [DANA_NOTE, PRIYA]) await w.write(path, '');
	await pass(5 * SECOND);
	const read = w.app.vault.read.bind(w.app.vault);
	w.app.vault.read = (file) => (file.path === DANA_NOTE ? Promise.reject(new Error('still in iCloud')) : read(file));
	await pass(MINUTE);
	assert.deepEqual([...w.server.notes.keys()], ['dana-ortiz']);
	w.app.vault.read = read;
	await pass(2 * HOUR);
	assert.equal(w.server.notes.size, 0);
});

test('a copy recognised on one device is a copy on the others: its words never go', async () => {
	const w = await one();
	await w.app.vault.create('2ofMe/People/Dana private.md', w.file(DANA_NOTE).content + ' and private words');
	await pass(MINUTE);
	await w.delete(DANA_NOTE);
	await pass(5 * MINUTE);
	await w.close();
	w.app.local.set('2ofme', JSON.stringify({ account: w.data.account, signedIn: true })); // the phone, which saw only the copy
	await w.open();
	await pass(2 * HOUR);
	assert.equal(w.server.requests.some((r) => r.body?.includes('private words')), false);
});

test('moved out of the folder on another device: gone here first, then there, or only in the settings: 2ofMe keeps the note', async () => {
	for (const what of ['the file comes', 'the settings come']) {
		const w = await one();
		const { content } = w.file(DANA_NOTE);
		const { peopleNotes } = w.data;
		await w.delete(DANA_NOTE);
		await pass(30 * SECOND);
		if (what === 'the file comes') await w.app.vault.create('Dana.md', content);
		else await w.arrives({ peopleNotes: { 'dana-ortiz': { wrote: {}, ...peopleNotes['dana-ortiz'], path: 'Dana.md' } } });
		await pass(HOUR);
		assert.equal(deletes(w), 0, what);
	}
});

test('kept in 2ofMe on one device, the others keep it too', async () => {
	const w = new World();
	w.server.people = crowd(11);
	await w.start();
	for (const path of w.paths().filter((p) => p.includes('Person'))) await w.write(path, 'Hello');
	await pass(MINUTE);
	const [before, local] = [w.data, w.app.local.get('2ofme') ?? ''];
	await w.delete('2ofMe/People');
	await pass(2 * MINUTE);
	w.windows[0]?.contentEl.button('Keep them in 2ofMe').click();
	await settle();
	const { peopleNotes } = w.data;
	assert.equal(Object.values(peopleNotes).every((n) => n.kept), true);
	await w.close();
	// The phone: the same notes, sent from there too, five of them gone so far.
	const phone = JSON.parse(local) as { gone: Record<string, string> };
	for (const id of Object.keys(before.peopleNotes).slice(0, 5)) phone.gone[id] = 'deleted';
	w.app.local.set('2ofme', JSON.stringify(phone));
	await w.open();
	await pass(HOUR);
	assert.equal(w.server.notes.size, 11);
});

test('blank the last time this device looked, written elsewhere since, then deleted here: it goes', async () => {
	const w = await new World().start();
	await w.close();
	await w.write(DANA_NOTE, 'From the laptop');
	w.server.notes.set('dana-ortiz', 'From the laptop');
	w.server.online = false;
	await pass(MINUTE);
	await w.open();
	await w.delete(DANA_NOTE);
	w.server.online = true;
	await pass(HOUR);
	assert.equal(w.server.notes.size, 0);
});

test('11 emptied at once, one of them open: it is one question about 11', async () => {
	const w = new World();
	w.server.people = crowd(11);
	await w.start();
	const notes = w.paths().filter((p) => p.includes('Person'));
	for (const path of notes) await w.write(path, 'Hello');
	await pass(MINUTE);
	w.app.show(w.file(notes[3] ?? ''));
	for (const path of notes) await w.write(path, '');
	await pass(10 * MINUTE);
	assert.equal(deletes(w), 0);
	assert.match(w.windows[0]?.title ?? '', /these 11 notes/);
});

test('moved out by another program, and Obsidian has not read it yet: it waits, then keeps the note', async () => {
	const w = await one();
	const { content } = w.file(DANA_NOTE);
	await w.delete(DANA_NOTE);
	w.app.unread.add('Dana.md');
	await w.app.vault.create('Dana.md', content);
	await pass(2 * HOUR);
	assert.equal(deletes(w), 0);
	w.app.unread.clear();
	await pass(HOUR);
	assert.equal(deletes(w), 0);
});

test('its id taken out, then older settings, then deleted: 2ofMe keeps the note', async () => {
	const w = await one();
	const older = w.data;
	await w.app.vault.modify(w.file(DANA_NOTE), 'Mine now');
	await w.arrives(older);
	await w.delete(DANA_NOTE);
	await pass(HOUR);
	assert.equal(deletes(w), 0);
});

test('settings that name a copy arrive before the copy does: its words never go', async () => {
	const w = await one();
	const { content } = w.file(DANA_NOTE);
	await w.arrives({ copies: ['2ofMe/People/Dana private.md'] });
	await w.delete(DANA_NOTE);
	await pass(5 * MINUTE);
	await w.arrives({ copies: [] }); // and an older one after
	await w.app.vault.create('2ofMe/People/Dana private.md', content + ' and private words');
	await pass(2 * HOUR);
	assert.equal(w.server.requests.some((r) => r.body?.includes('private words')), false);
});

test('Keep, said on another device, holds while its files are still here, and for emptied ones', async () => {
	for (const what of ['deleted', 'emptied']) {
		const w = await one();
		const { peopleNotes } = w.data;
		await w.arrives({ peopleNotes: { 'dana-ortiz': { path: '', wrote: {}, ...peopleNotes['dana-ortiz'], deleted: true, kept: true } } });
		await pass(MINUTE);
		if (what === 'deleted') await w.delete(DANA_NOTE);
		else await w.write(DANA_NOTE, '');
		await pass(HOUR);
		assert.equal(deletes(w), 0, what);
		assert.equal(w.server.notes.get('dana-ortiz'), 'Hello');
	}
});

test('kept, then written in again and deleted: the new text goes from 2ofMe', async () => {
	const w = await one();
	const { peopleNotes } = w.data;
	await w.arrives({ peopleNotes: { 'dana-ortiz': { path: '', wrote: {}, ...peopleNotes['dana-ortiz'], kept: true } } });
	await w.write(DANA_NOTE, 'New words');
	await pass(MINUTE);
	assert.equal(w.server.notes.get('dana-ortiz'), 'New words');
	await w.delete(DANA_NOTE);
	await pass(5 * MINUTE);
	assert.equal(w.server.notes.size, 0);
});

test('an open note being rewritten keeps its own two minutes, whatever else is deleted', async () => {
	const w = new World();
	w.server.people = [DANA, person('priya-shah')];
	await w.start();
	const PRIYA = '2ofMe/People/Priya Shah.md';
	for (const path of [DANA_NOTE, PRIYA]) await w.write(path, 'Hello');
	await pass(MINUTE);
	w.app.show(w.file(DANA_NOTE));
	await w.delete(PRIYA);
	await pass(55 * SECOND);
	await w.write(DANA_NOTE, '');
	await pass(30 * SECOND);
	assert.deepEqual([...w.server.notes.keys()], ['dana-ortiz']);
	await w.write(DANA_NOTE, 'Rewritten');
	await pass(5 * MINUTE);
	assert.equal(w.server.notes.get('dana-ortiz'), 'Rewritten');
	assert.equal(deletes(w), 1);
});

test('a duplicate deleted, and the note renamed to its name by another program: the note is still theirs', async () => {
	const w = await one();
	const { content } = w.file(DANA_NOTE);
	await w.app.vault.create('2ofMe/People/Dana private.md', content);
	await pass(MINUTE);
	await w.delete('2ofMe/People/Dana private.md');
	await pass(5 * MINUTE);
	await w.delete(DANA_NOTE);
	await w.app.vault.create('2ofMe/People/Dana private.md', content);
	await pass(HOUR);
	assert.equal(deletes(w), 0);
	await w.write('2ofMe/People/Dana private.md', 'Still sent');
	await pass(5 * MINUTE);
	assert.equal(w.server.notes.get('dana-ortiz'), 'Still sent');
});

test('ten emptied and given back their text do not count with an open one being rewritten', async () => {
	const w = new World();
	w.server.people = crowd(11);
	await w.start();
	const notes = w.paths().filter((p) => p.includes('Person'));
	for (const path of notes) await w.write(path, 'Hello');
	await pass(MINUTE);
	const [last = '', ...ten] = notes;
	for (const path of ten) await w.write(path, '');
	await pass(5 * SECOND);
	for (const path of ten) await w.write(path, 'Hello');
	await pass(40 * SECOND);
	w.app.show(w.file(last));
	await w.write(last, '');
	await pass(50 * SECOND);
	assert.equal(w.server.notes.size, 11);
	assert.equal(w.windows.length, 0);
});

test('Keep, said while a send is on its way, still holds', async () => {
	const w = await one();
	const { peopleNotes } = w.data;
	w.server.next = [
		async () => {
			await w.arrives({ peopleNotes: { 'dana-ortiz': { path: '', wrote: {}, ...peopleNotes['dana-ortiz'], kept: true } } });
			return null;
		},
	];
	await w.write(DANA_NOTE, 'Hello again');
	await pass(MINUTE);
	await w.write(DANA_NOTE, '');
	await pass(HOUR);
	assert.equal(deletes(w), 0);
});
