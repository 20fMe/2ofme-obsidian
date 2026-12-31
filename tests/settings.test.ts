// The plugin's page in Obsidian's settings, and the folder it writes in.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { App as RealApp } from 'obsidian';
import { FolderPicker } from '../src/folder-picker';
import { Modal, SuggestModal } from './fake-obsidian';
import { crowd, DANA_NOTE, HOUR, MINUTE, pass, settle, World } from './world';

test('not connected, there is one thing to do', async () => {
	const w = await new World().open();
	const page = await w.settings();
	assert.deepEqual(page.rows.map((r) => r.name), ['Connect to 2ofMe']);
	page.button('Connect 2ofMe').click();
	await settle();
	assert.equal(w.browser.length, 1);
});

test('says how many people each choice is, and makes that many notes', async () => {
	const w = new World();
	w.server.people = crowd(3);
	await w.open();
	await w.signIn();
	const page = await w.settings();
	assert.deepEqual(page.row('Who gets a note').dropdowns[0]?.options, {
		'5': 'Very close (1 person)',
		'4': 'Close or closer (2 people)',
		'3': 'Friendly or closer (3 people)',
		'2': 'Acquaintance or closer (1,200 people)',
	});
	assert.deepEqual(w.paths(), []);
	assert.match(page.row('Create notes').desc, /don’t change, unless one in that folder has a person’s 2ofMe ID: what you wrote in it is sent/);
	await page.button('Create notes for 3 people').click();
	await settle();
	assert.equal(w.paths().filter((p) => p.includes('People')).length, 3);
	assert.ok((await w.settings()).button('Sync now'));
});

test('opening the page asks how many people there are once, and nothing when not connected', async () => {
	const w = await new World().open();
	const asked = () => w.server.requests.filter((r) => r.url.includes('/counts')).length;
	await w.settings();
	assert.equal(asked(), 0);
	await w.start();
	const before = asked();
	await w.settings();
	assert.equal(asked(), before + 1);
});

test('opened again, the page says what is true now', async () => {
	const w = await new World().start();
	assert.match((await w.settings()).row('Sync now').desc, /^Your notes are updated/);
	w.server.online = false;
	await w.write(DANA_NOTE, 'Hello');
	await pass(5 * MINUTE);
	assert.match((await w.settings()).row('Sync now').desc, /^1 note hasn’t gone to 2ofMe yet/);
	w.server.online = true;
	await pass(HOUR);
	assert.match((await w.settings()).row('Sync now').desc, /^Your notes are updated/);
});

test('Sync now, with the page open: it ends on what is true once notes are sent', async () => {
	const w = await new World().start();
	const page = await w.settings();
	await page.button('Sync now').click();
	await settle();
	assert.match(page.row('Sync now').desc, /^Your notes are updated/);
});

test('another choice writes nothing until Create notes is pressed', async () => {
	const w = await new World().start();
	const page = await w.settings();
	await page.row('Who gets a note').dropdowns[0]?.pick('2');
	await settle();
	w.server.requests = [];
	await pass(HOUR);
	assert.ok(w.server.requests.some((r) => r.url.includes('/people?strength=3')));
	assert.ok(w.server.requests.every((r) => !r.url.includes('strength=2')));
	assert.ok(page.button('Create notes for 1,200 people'));
});

test('with no connection, the page says so and offers no button that would fail', async () => {
	const w = await new World().open();
	await w.signIn();
	w.server.online = false;
	const page = await w.settings();
	assert.match(page.row('Create notes').desc, /can't be reached/);
	assert.equal(page.row('Create notes').buttons.length, 0);
});

async function change(w: World, path: string): Promise<void> {
	(await w.settings()).button('Change folder').click();
	(Modal.shown.at(-1) as SuggestModal<unknown>).onChooseSuggestion({ path, isNew: true });
	await settle();
}

test('changing the folder moves the notes, and they go on as before', async () => {
	const w = await new World().start();
	await w.write(DANA_NOTE, 'Hello');
	await pass(MINUTE);
	await change(w, 'Work/Network');
	assert.deepEqual(w.paths(), ['Work/Network/Companies/Acme.md', 'Work/Network/People/Dana Ortiz.md']);
	await w.write('Work/Network/People/Dana Ortiz.md', 'Hello again');
	await pass(HOUR);
	assert.equal(w.server.notes.get('dana-ortiz'), 'Hello again');
	assert.equal(w.server.asked.some((a) => a.startsWith('DELETE')), false);
	assert.equal(w.data.folder, 'Work/Network');
});

test("a folder that already has a People folder is refused, and nothing in it changes", async () => {
	const w = await new World().start();
	await w.app.vault.createFolder('Work');
	await w.app.vault.createFolder('Work/People');
	await w.app.vault.create('Work/People/Mine.md', 'Mine');
	await change(w, 'Work');
	assert.equal(w.said.at(-1), 'There is already a folder with this name.');
	assert.equal(w.data.folder, '2ofMe');
	assert.ok(w.paths().includes(DANA_NOTE));
	assert.equal(w.file('Work/People/Mine.md').content, 'Mine');
});

test('People renamed in Obsidian: the settings follow, and nothing is deleted or made twice', async () => {
	const w = await new World().start();
	await w.write(DANA_NOTE, 'Hello');
	await pass(MINUTE);
	const folder = w.app.vault.getFolderByPath('2ofMe/People');
	assert.ok(folder);
	await w.app.vault.rename(folder, '2ofMe/Contacts');
	await pass(HOUR);
	assert.equal(w.data.people, 'Contacts');
	assert.deepEqual(w.paths(), ['2ofMe/Companies/Acme.md', '2ofMe/Contacts/Dana Ortiz.md']);
	assert.equal(w.server.notes.get('dana-ortiz'), 'Hello');
});

test('the folder picker offers the vault, and a new name once', async () => {
	const w = new World();
	await w.app.vault.createFolder('Work');
	await w.app.vault.createFolder('Work/Clients');
	const picker = new FolderPicker(w.app as unknown as RealApp, (f) => f.path !== 'Work/Clients', () => {});
	assert.deepEqual(picker.getSuggestions(''), [{ path: 'Work', isNew: false }]);
	assert.deepEqual(picker.getSuggestions('work'), [{ path: 'Work', isNew: false }]);
	assert.deepEqual(picker.getSuggestions(' Work//New/ '), [{ path: 'Work/New', isNew: true }]);
	assert.deepEqual(picker.getSuggestions('/'), []);
});

test('only one of the two folders can move: both stay where they were', async () => {
	const w = await new World().start();
	const before = w.paths();
	const rename = w.app.vault.rename.bind(w.app.vault);
	w.app.vault.rename = async (file, to) => {
		if (to === 'Contacts/Companies') throw new Error('Destination file already exists!');
		return rename(file, to);
	};
	await change(w, 'Contacts');
	assert.deepEqual(w.paths(), before);
	assert.equal(w.data.folder, '2ofMe');
	await w.write(DANA_NOTE, 'Hello');
	await pass(MINUTE);
	assert.equal(w.server.notes.get('dana-ortiz'), 'Hello');
});
