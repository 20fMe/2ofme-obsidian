import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse } from 'yaml';
import { day, initials } from '../src/contacts-view';
import { Plugin, storage } from './fake-obsidian';
import { ACME, crowd, DANA, HOUR, pass, person, said, settle, World } from './world';

const LIST = '2ofMe/Contacts.base';
const shown = (w: World, path = LIST) => (parse(w.file(path).content) as { filters: { and: string[] } }).filters.and[0];

/** Dana and Omar have a photo, Lena has none. */
async function withPhotos(): Promise<World> {
	const w = new World();
	w.server.people = [{ ...DANA, photo: 7 }, person('omar-haddad', { photo: 3 }), person('lena-berg')];
	w.server.photos.set('dana-ortiz', 'dana 7').set('omar-haddad', 'omar 3');
	return w.start();
}

test('Create notes also makes Contacts, a list of the People folder, last talked first', async () => {
	const w = await new World().start();
	assert.deepEqual(parse(w.file(LIST).content), {
		filters: { and: ['file.inFolder("2ofMe/People")', 'file.ext == "md"'] },
		properties: { 'file.name': { displayName: 'Name' } },
		views: [
			{
				type: '2ofme-contacts',
				name: 'Contacts',
				order: ['file.name', 'Company', 'Email', 'Last talked'],
				sort: [{ property: 'Last talked', direction: 'DESC' }],
			},
		],
	});
});

test('no list is made when Obsidian’s Bases are off, and it comes once they are on', async () => {
	const w = new World();
	Plugin.bases = false;
	await w.start();
	assert.equal(w.app.vault.getFileByPath(LIST), null);
	await w.close();
	Plugin.bases = true;
	await w.open();
	assert.ok(w.file(LIST));
});

test('a sync leaves the list as the person changed it', async () => {
	const w = await new World().start();
	await w.app.vault.modify(w.file(LIST), `${w.file(LIST).content}# mine\n`);
	const before = w.file(LIST).content;
	await w.sync();
	assert.equal(w.file(LIST).content, before);
});

test('a deleted list comes back only with Create notes', async () => {
	const w = await new World().start();
	await w.delete(LIST);
	await w.sync();
	assert.equal(w.app.vault.getFileByPath(LIST), null);
	await w.plugin.makeNotes();
	await settle();
	assert.ok(w.file(LIST));
});

test('someone’s own Contacts file is never touched', async () => {
	const w = new World();
	await w.app.vault.createFolder('2ofMe');
	await w.app.vault.create(LIST, 'views: []\n');
	await w.start();
	assert.equal(w.file(LIST).content, 'views: []\n');
	assert.ok(w.file('2ofMe/Contacts 2.base'));
});

test('the plugin uninstalled, then installed again: the same list, and it shows the folder of now', async () => {
	const w = await new World().start();
	await w.close();
	w.app.dataJson = null;
	await w.app.vault.rename(w.app.vault.getAbstractFileByPath('2ofMe/People')!, '2ofMe/Friends');
	await w.start();
	assert.deepEqual(w.app.vault.getAllFolders().map((f) => f.path).includes('2ofMe/People'), true);
	assert.equal(w.app.vault.getFileByPath('2ofMe/Contacts 2.base'), null);
	assert.equal(shown(w), 'file.inFolder("2ofMe/People")');
});

test('the People folder renamed in Obsidian: the list follows, and so does a list moved or renamed', async () => {
	const w = await new World().start();
	await w.app.vault.rename(w.file(LIST), 'Everyone.base');
	await w.app.vault.rename(w.app.vault.getAbstractFileByPath('2ofMe/People')!, '2ofMe/Friends');
	await settle();
	assert.equal(shown(w, 'Everyone.base'), 'file.inFolder("2ofMe/Friends")');
	await w.sync();
	assert.equal(w.app.vault.getFileByPath(LIST), null);
});

test('the whole folder renamed in Obsidian: the list is still the one we know', async () => {
	const w = await new World().start();
	await w.app.vault.rename(w.app.vault.getAbstractFileByPath('2ofMe')!, 'CRM');
	await settle();
	assert.equal(shown(w, 'CRM/Contacts.base'), 'file.inFolder("CRM/People")');
	await w.plugin.makeNotes();
	assert.equal(w.app.vault.getFileByPath('CRM/Contacts 2.base'), null);
});

test('another folder picked in the settings: the list goes along', async () => {
	const w = await new World().start();
	w.plugin.data.folder = 'Work';
	await w.plugin.notes.renameFolder('2ofMe/People', 'Work/People');
	await w.plugin.contacts.move('2ofMe', 'Work');
	await settle();
	assert.equal(shown(w, 'Work/Contacts.base'), 'file.inFolder("Work/People")');
	assert.equal(w.app.vault.getFileByPath(LIST), null);
});

test('photos are downloaded once, on this device: nothing of them is in the vault or in data.json', async () => {
	const w = await withPhotos();
	assert.deepEqual(w.photos, { 'dana-ortiz': 7, 'omar-haddad': 3 });
	await w.sync();
	assert.equal(w.server.asked.filter((a) => a.endsWith('/photo')).length, 0);
	assert.ok(![...w.app.vault.all.keys()].some((p) => /photo|jpe?g/i.test(p)));
	assert.ok(!/photo/i.test(w.app.dataJson ?? ''));
	await w.close();
	await w.open();
	assert.equal(w.server.asked.filter((a) => a.endsWith('/photo')).length, 0);
});

test('a new photo replaces the old one, and one taken away, or of someone no longer listed, goes', async () => {
	const w = await withPhotos();
	w.server.people = [{ ...DANA, photo: 8 }, person('lena-berg')];
	await w.sync();
	assert.deepEqual(w.photos, { 'dana-ortiz': 8 });
	assert.equal(w.server.count('GET /obsidian/people/dana-ortiz/photo'), 1);
	w.server.people = [DANA];
	await w.sync();
	assert.deepEqual(w.photos, {});
});

test('one photo refused stops no other, and no photo stops a note', async () => {
	const w = new World();
	w.server.people = [person('no-photo', { photo: 1 }), { ...DANA, photo: 7 }];
	w.server.photos.set('dana-ortiz', 'dana');
	await w.start();
	assert.deepEqual(w.photos, { 'dana-ortiz': 7 });
	assert.ok(w.file('2ofMe/People/No Photo.md'));
});

test('2ofMe asks to wait: the photos stop there, and the next sync goes on', async () => {
	const w = new World();
	w.server.people = crowd(40).map((p) => ({ ...p, photo: 1 }));
	for (const p of w.server.people) w.server.photos.set(p.person, p.name);
	const { server } = w;
	const real = server.answer.bind(server);
	let busy = true;
	let asked = 0;
	server.answer = (r) => (busy && r.url.endsWith('/photo') ? (asked++, Promise.resolve(said(429, {}, { 'Retry-After': '30' }))) : real(r));
	await w.start();
	assert.ok(asked <= 4, `${asked}`);
	busy = false;
	await pass(HOUR);
	assert.equal(Object.keys(w.photos).length, 40);
});

test('no list, no photos', async () => {
	const w = new World();
	Plugin.bases = false;
	w.server.people = [{ ...DANA, photo: 7 }];
	await w.start();
	assert.equal(w.server.requests.filter((r) => r.url.endsWith('/photo')).length, 0);
});

test('Disconnect deletes the photos from this device, and signing in again brings them back', async () => {
	const w = await withPhotos();
	await w.plugin.disconnect();
	await settle();
	assert.equal([...storage.values()].reduce((n, rows) => n + rows.size, 0), 0);
	await w.signIn();
	await settle();
	assert.deepEqual(w.photos, { 'dana-ortiz': 7, 'omar-haddad': 3 });
});

test('disconnected while photos were on their way: none is kept', async () => {
	const w = await withPhotos();
	w.server.people = [{ ...DANA, photo: 9 }];
	const { server } = w;
	const real = server.answer.bind(server);
	let let_go = () => undefined as void;
	server.answer = async (r) => {
		if (r.url.endsWith('/photo')) await new Promise<void>((go) => (let_go = go));
		return real(r);
	};
	await w.plugin.sync();
	await settle();
	await w.plugin.disconnect();
	let_go();
	await settle();
	assert.equal([...storage.values()].reduce((n, rows) => n + rows.size, 0), 0);
});

test('initials and days read as in 2ofMe', () => {
	assert.equal(initials('Dana Ortiz'), 'DO');
	assert.equal(initials('Ana Maria de la Cruz'), 'AC');
	assert.equal(initials('Élodie'), 'É');
	assert.equal(initials('Sam (Acme)'), 'S');
	assert.equal(initials('+1 555 0100'), '');
	assert.equal(day('dana@acme.example'), null);
	new World(); // 31 December 2026
	assert.match(day('2026-12-18') ?? '', /18/);
	assert.doesNotMatch(day('2026-12-18') ?? '', /2026/);
	assert.match(day('2025-12-18') ?? '', /2025/);
});

test('company notes stay out of the list', async () => {
	const w = await new World().start();
	assert.ok(w.file(`2ofMe/Companies/${ACME.name}.md`));
	assert.equal(shown(w), 'file.inFolder("2ofMe/People")');
});
