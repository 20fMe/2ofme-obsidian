import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse } from 'yaml';
import { day, initials } from '../src/contacts-view';
import { Photos } from '../src/photos';
import { connections, Plugin, storage, TFile } from './fake-obsidian';
import { ACME, crowd, DANA, DANA_NOTE, HOUR, pass, person, said, settle, World } from './world';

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
				createdBy: '2ofMe',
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

test('the plugin uninstalled, then installed again: the same list', async () => {
	const w = await new World().start();
	await w.app.vault.modify(w.file(LIST), `${w.file(LIST).content}# mine\n`);
	const before = w.file(LIST).content;
	await w.close();
	w.app.dataJson = null;
	await w.start();
	assert.equal(w.file(LIST).content, before);
	assert.equal(w.app.vault.getFileByPath('2ofMe/Contacts 2.base'), null);
});

test('someone’s own list with our look, of another folder, or that only names it, is never taken over', async () => {
	for (const own of [
		'filters:\n  and:\n    - file.inFolder("Work")\nviews:\n  - type: 2ofme-contacts\n',
		'# like 2ofme-contacts\nfilters:\n  and:\n    - file.inFolder("2ofMe/People")\nviews:\n  - type: table\n',
	]) {
		const w = new World();
		await w.app.vault.createFolder('2ofMe');
		await w.app.vault.create(LIST, own);
		await w.start();
		assert.equal(w.file(LIST).content, own);
		assert.ok(w.file('2ofMe/Contacts 2.base'));
	}
});

test('the list deleted, and a file of someone’s own put in its place: never moved or changed', async () => {
	const w = await new World().start();
	await w.delete(LIST);
	const own = 'filters:\n  and:\n    - file.inFolder("2ofMe/People")\nviews:\n  - type: table\n';
	await w.app.vault.create(LIST, own);
	await w.plugin.contacts.move('2ofMe', 'Work');
	await w.app.vault.rename(w.app.vault.getAbstractFileByPath('2ofMe/People')!, '2ofMe/Friends');
	await w.sync();
	assert.equal(w.file(LIST).content, own);
});

test('the list follows its folder, and the person’s own views and formulas stay as they are', async () => {
	const w = await new World().start();
	const own = '    filters: file.inFolder("2ofMe/People")\n';
	await w.app.vault.modify(w.file(LIST), w.file(LIST).content + own);
	await w.app.vault.rename(w.app.vault.getAbstractFileByPath('2ofMe/People')!, '2ofMe/Friends');
	await settle();
	assert.equal(shown(w), 'file.inFolder("2ofMe/Friends")');
	assert.ok(w.file(LIST).content.endsWith(own));
});

test('the folder renamed twice in a row, to a name YAML has to quote: the list shows the last', async () => {
	const w = await new World().start();
	await w.app.vault.rename(w.app.vault.getAbstractFileByPath('2ofMe/People')!, "2ofMe/Sam's: friends #1");
	await w.app.vault.rename(w.app.vault.getAbstractFileByPath("2ofMe/Sam's: friends #1")!, '2ofMe/Clients');
	await settle();
	assert.equal(shown(w), 'file.inFolder("2ofMe/Clients")');
	await w.app.vault.rename(w.app.vault.getAbstractFileByPath('2ofMe/Clients')!, "2ofMe/Sam's: friends #1");
	await settle();
	assert.equal(shown(w), `file.inFolder("2ofMe/Sam's: friends #1")`);
});

test('an older list comes from another device after the settings: the next sync sets it right', async () => {
	const w = await new World().start();
	const older = w.file(LIST).content;
	await w.app.vault.rename(w.app.vault.getAbstractFileByPath('2ofMe/People')!, '2ofMe/Friends');
	await settle();
	await w.app.vault.modify(w.file(LIST), older);
	await w.sync();
	assert.equal(shown(w), 'file.inFolder("2ofMe/Friends")');
});

test('the person points the list at another folder: it stays there', async () => {
	const w = await new World().start();
	await w.app.vault.modify(w.file(LIST), w.file(LIST).content.replace('2ofMe/People', 'Work'));
	await w.app.vault.rename(w.app.vault.getAbstractFileByPath('2ofMe/People')!, '2ofMe/Friends');
	await w.sync();
	assert.equal(shown(w), 'file.inFolder("Work")');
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

/** Holds every photo asked for until it is let go. */
function holdPhotos(w: World): () => void {
	const real = w.server.answer.bind(w.server);
	const waiting: (() => void)[] = [];
	w.server.answer = async (r) => {
		const answer = await real(r);
		if (r.url.endsWith('/photo')) await new Promise<void>((go) => waiting.push(go));
		return answer;
	};
	return () => {
		w.server.answer = real;
		for (const go of waiting) go();
	};
}

test('the list deleted: the photos go at the next sync', async () => {
	const w = await withPhotos();
	await w.delete(LIST);
	await w.sync();
	assert.deepEqual(w.photos, {});
});

test('someone taken off the list while their photo was on its way: it is not kept', async () => {
	const w = await withPhotos();
	w.server.people = [{ ...DANA, photo: 9 }];
	const go = holdPhotos(w);
	await w.plugin.sync();
	await settle();
	w.server.people = [person('lena-berg')];
	await w.plugin.sync();
	await settle();
	go();
	await settle();
	assert.deepEqual(w.photos, {});
	assert.equal((await w.list().faces())['Dana Ortiz'], 'DO');
});

test('a new photo announced, then refused as gone: the old one goes too', async () => {
	const w = await withPhotos();
	w.server.people = [{ ...DANA, photo: 8 }];
	w.server.photos.delete('dana-ortiz');
	await w.sync();
	assert.deepEqual(w.photos, {});
});

test('the list shows each photo, or initials, and takes them off on Disconnect', async () => {
	const w = await withPhotos();
	const { faces } = w.list();
	assert.deepEqual(await faces(), { 'Dana Ortiz': 'dana 7', 'Omar Haddad': 'omar 3', 'Lena Berg': 'LB' });
	w.server.people = [{ ...DANA, photo: 8 }, person('omar-haddad'), person('lena-berg')];
	w.server.photos.set('dana-ortiz', 'dana 8');
	await w.sync();
	assert.deepEqual(await faces(), { 'Dana Ortiz': 'dana 8', 'Omar Haddad': 'OH', 'Lena Berg': 'LB' });
	await w.plugin.disconnect();
	assert.deepEqual(await faces(), { 'Dana Ortiz': 'DO', 'Omar Haddad': 'OH', 'Lena Berg': 'LB' });
});

test('uninstalled without Disconnect: the photos stay on the device, as the user guide says', async () => {
	const w = await withPhotos();
	const { photos } = w;
	await w.close();
	w.app.dataJson = null;
	assert.deepEqual(w.photos, photos);
	assert.deepEqual(photos, { 'dana-ortiz': 7, 'omar-haddad': 3 });
});

test('two accounts on one computer, with the same person and the same number: each sees its own photo', async () => {
	const alex = await withPhotos();
	await alex.close();
	const blake = new World(alex);
	blake.server.account = 'mark-of-blake';
	blake.server.people = [{ ...DANA, photo: 7 }];
	blake.server.photos.set('dana-ortiz', 'the Dana of Blake');
	await blake.start();
	assert.equal((await blake.list().faces())['Dana Ortiz'], 'the Dana of Blake');
	await blake.close();
	blake.server.online = false;
	await alex.open();
	assert.equal((await alex.list().faces())['Dana Ortiz'], 'dana 7');
	await blake.open();
	assert.equal((await blake.list().faces())['Dana Ortiz'], 'the Dana of Blake');
});

test('another account’s settings arrive while photos are on their way, and with the list open: no photo is shown or added', async () => {
	const w = await withPhotos();
	const { faces } = w.list();
	const kept = w.photos;
	w.server.people = [{ ...DANA, photo: 9 }];
	const go = holdPhotos(w);
	await w.plugin.sync();
	await settle();
	await w.arrives({ account: 'mark-of-blake', peopleNotes: { 'dana-ortiz': { path: DANA_NOTE, wrote: {} } } });
	go();
	await settle();
	assert.equal(w.photos['dana-ortiz'], kept['dana-ortiz']);
	assert.equal((await faces())['Dana Ortiz'], 'DO');
	assert.equal((await w.list().faces())['Dana Ortiz'], 'DO');
});

test('Disconnect deletes the photos even when they can’t be read, or another window holds them open', async () => {
	const w = await withPhotos();
	const name = w.device.photos;
	await w.close();
	connections.unreadable = true;
	await w.open();
	connections.unreadable = false;
	assert.equal([...connections.open].filter((c) => c.name === name).length, 0, 'left open after it could not be read');
	let redrawn = 0;
	const other = new Photos(name, () => redrawn++);
	await other.load();
	assert.ok(other.url('dana-ortiz'));
	redrawn = 0;
	assert.equal([...connections.open].filter((c) => c.name === name).length, 1);
	await w.plugin.disconnect();
	await settle();
	assert.equal(storage.has(name), false);
	assert.equal(other.url('dana-ortiz'), undefined);
	assert.equal(redrawn, 1, 'the other window shows initials too');
});

test('a copied vault on the same computer: its copy shows initials, and the first keeps its photos', async () => {
	const a = await withPhotos();
	const { photos } = a;
	await a.close();
	const b = new World(a);
	b.server = a.server;
	b.app.dataJson = a.app.dataJson;
	await b.app.vault.createFolder('2ofMe');
	await b.app.vault.createFolder('2ofMe/People');
	await b.app.vault.create(DANA_NOTE, a.file(DANA_NOTE).content);
	await b.open();
	assert.deepEqual(await b.list().faces(), { 'Dana Ortiz': 'DO' });
	await b.plugin.disconnect();
	await b.close();
	assert.deepEqual(a.photos, photos);
	await a.open();
	assert.equal((await a.list().faces())['Dana Ortiz'], 'dana 7');
});

test('Blake’s settings arrive while photos of Alex are on their way, and Blake signs in: only photos of Blake, also after a restart', async () => {
	const w = await withPhotos();
	const alexes = w.device.photos;
	w.server.people = [{ ...DANA, photo: 9 }];
	w.server.photos.set('dana-ortiz', 'the new Dana of Alex');
	const go = holdPhotos(w);
	await w.plugin.sync();
	await settle();
	await w.arrives({ account: 'mark-of-blake', peopleNotes: { 'dana-ortiz': { path: DANA_NOTE, wrote: {} } } });
	w.server.account = 'mark-of-blake';
	w.server.photos.set('dana-ortiz', 'the Dana of Blake');
	await w.signIn();
	go();
	await settle();
	const dana = async () => (await w.list().faces())['Dana Ortiz'];
	assert.equal(await dana(), 'the Dana of Blake');
	assert.equal(storage.has(alexes), false);
	await w.close();
	w.server.online = false;
	await w.open();
	assert.equal(await dana(), 'the Dana of Blake');
});

test('a note deleted, and a private one made in its place: it never gets the photo', async () => {
	const w = await withPhotos();
	await w.delete(DANA_NOTE);
	const told = w.app.metadataCache.trigger;
	w.app.metadataCache.trigger = () => undefined; // Obsidian hasn't said yet that it read the new note
	await w.app.vault.create(DANA_NOTE, 'A private note');
	assert.equal(w.data.peopleNotes['dana-ortiz']?.path, DANA_NOTE);
	assert.equal((await w.list().faces())['Dana Ortiz'], 'DO');
	w.app.metadataCache.trigger = told;
	assert.equal((await w.list().faces())['Dana Ortiz'], 'DO');
	await w.sync();
	assert.equal((await w.list().faces())['Dana Ortiz'], 'DO');
});

test('a photo the device could not delete is deleted at the next sync', async () => {
	const w = await withPhotos();
	connections.undone = true;
	w.server.people = [person('lena-berg')];
	await w.sync();
	assert.equal(Object.keys(w.photos).length, 2);
	connections.undone = false;
	await w.sync();
	assert.deepEqual(w.photos, {});
});

test('settings of the same account arrive while photos go: they all go', async () => {
	const w = await withPhotos();
	const { data } = w;
	const real = w.server.answer.bind(w.server);
	w.server.people = [person('lena-berg')];
	let sent = false;
	w.server.answer = async (r) => {
		const answer = await real(r);
		if (!sent && r.url.includes('/companies')) {
			sent = true;
			setImmediate(() => void w.arrives(data));
		}
		return answer;
	};
	await w.sync();
	await settle();
	assert.deepEqual(w.photos, {});
});

test('only the list made here is moved: not one of the same look put in its place, nor one there before', async () => {
	const own = 'filters:\n  and:\n    - file.inFolder("2ofMe/People")\nviews:\n  - type: 2ofme-contacts\n    name: Mine\n';
	const put = await new World().start();
	await put.delete(LIST);
	await put.app.vault.create(LIST, own);
	await put.app.vault.createFolder('Work');
	await put.plugin.contacts.move('2ofMe', 'Work');
	assert.equal(put.file(LIST).content, own);
	const before = new World();
	await before.app.vault.createFolder('2ofMe');
	await before.app.vault.create(LIST, own);
	await before.start();
	await before.app.vault.createFolder('Work');
	await before.plugin.contacts.move('2ofMe', 'Work');
	assert.equal(before.file(LIST).content, own);
});

test('the person’s own filter on a folder of before stays, and only the folder of now is followed', async () => {
	const w = await new World().start();
	await w.app.vault.rename(w.app.vault.getAbstractFileByPath('2ofMe/People')!, '2ofMe/Friends');
	await settle();
	await w.app.vault.createFolder('2ofMe/People'); // an archive
	await w.app.vault.modify(w.file(LIST), w.file(LIST).content.replace('  and:\n', '  and:\n    - file.inFolder("2ofMe/People")\n'));
	await w.app.vault.rename(w.app.vault.getAbstractFileByPath('2ofMe/Friends')!, '2ofMe/Clients');
	await settle();
	await w.app.vault.rename(w.app.vault.getAbstractFileByPath('2ofMe/People')!, 'Archive');
	await w.sync();
	const { and } = (parse(w.file(LIST).content) as { filters: { and: string[] } }).filters;
	assert.deepEqual(and, ['file.inFolder("2ofMe/People")', 'file.inFolder("2ofMe/Clients")', 'file.ext == "md"']);
});

test('the list written another way in YAML follows too, and a comment stays', async () => {
	for (const filters of ['filters: {and: [\'file.inFolder("2ofMe/People")\', \'file.ext == "md"\']} # mine', 'filters:\n  and:\n    # file.inFolder("2ofMe/People")\n    - file.inFolder("2ofMe/People") # mine']) {
		const w = await new World().start();
		const { content } = w.file(LIST);
		await w.app.vault.modify(w.file(LIST), `${filters}\n${content.slice(content.indexOf('properties:'))}`);
		await w.app.vault.rename(w.app.vault.getAbstractFileByPath('2ofMe/People')!, "2ofMe/Sam's, all");
		await settle();
		assert.equal(shown(w), `file.inFolder("2ofMe/Sam's, all")`);
		assert.ok(w.file(LIST).content.includes(' # mine'));
	}
});

test('photos the device could not delete on Disconnect: not shown again, and deleted when Obsidian opens', async () => {
	const w = await withPhotos();
	const name = w.device.photos;
	connections.stuck = true;
	await w.plugin.disconnect();
	assert.ok(storage.has(name));
	assert.equal((await w.list().faces())['Dana Ortiz'], 'DO');
	await w.close();
	w.server.online = false;
	await w.open();
	assert.equal((await w.list().faces())['Dana Ortiz'], 'DO');
	assert.ok(storage.has(name));
	await w.close();
	connections.stuck = false;
	await w.open();
	await settle();
	assert.equal(storage.has(name), false);
	assert.deepEqual(w.device.photosToDelete, []);
});

test('a photo taken away leaves an open list at once, while others are still on their way', async () => {
	const w = await withPhotos();
	const { faces } = w.list();
	assert.equal((await faces())['Omar Haddad'], 'omar 3');
	w.server.people = [{ ...DANA, photo: 9 }, person('omar-haddad'), person('lena-berg')];
	const go = holdPhotos(w);
	await w.plugin.sync();
	await settle();
	assert.equal((await faces())['Omar Haddad'], 'OH');
	go();
	await settle();
});

test('no photo is downloaded when the list can’t be shown, or when it is someone’s own', async () => {
	const own = await withPhotos();
	await own.app.vault.modify(own.file(LIST), 'views:\n  - type: table\n');
	await own.sync();
	assert.deepEqual(own.photos, {});
	const off = await withPhotos();
	await off.close();
	Plugin.bases = false;
	try {
		await off.open();
		off.server.people = [{ ...DANA, photo: 9 }];
		off.server.asked = [];
		await off.sync();
		assert.equal(off.server.asked.some((a) => a.includes('photo')), false);
	} finally {
		Plugin.bases = true;
	}
});

test('someone’s own list lands in place of ours while it is being changed: it stays as it came', async () => {
	const w = await new World().start();
	const own = 'filters:\n  and:\n    - file.inFolder("2ofMe/People")\nviews:\n  - type: table\n';
	const { process } = w.app.vault;
	w.app.vault.process = async (file, change) => {
		if (file.path === LIST) file.content = own;
		return process.call(w.app.vault, file, change);
	};
	await w.app.vault.rename(w.app.vault.getAbstractFileByPath('2ofMe/People')!, '2ofMe/Friends');
	await settle();
	assert.equal(w.file(LIST).content, own);
});

test('the new folder named only in a comment: the list still follows', async () => {
	const w = await new World().start();
	await w.app.vault.modify(w.file(LIST), w.file(LIST).content.replace(/(- .*file\.ext.*)/, '$1 # file.inFolder("2ofMe/Friends")'));
	await w.app.vault.rename(w.app.vault.getAbstractFileByPath('2ofMe/People')!, '2ofMe/Friends');
	await settle();
	assert.equal(shown(w), 'file.inFolder("2ofMe/Friends")');
});

test('a folder with many notes renamed: the list is read a few times, not once for each note', async () => {
	const w = new World();
	w.server.people = crowd(200);
	await w.start();
	const { read } = w.app.vault;
	let reads = 0;
	w.app.vault.read = (file) => {
		if (file.path.endsWith('.base')) reads++;
		return read.call(w.app.vault, file);
	};
	await w.app.vault.rename(w.app.vault.getAbstractFileByPath('2ofMe')!, 'CRM');
	await settle();
	assert.equal(shown(w, 'CRM/Contacts.base'), 'file.inFolder("CRM/People")');
	assert.ok(reads < 10, `${reads} reads`);
});

test('the person shows an archive that has the old name of the folder, then moves it: the list stays on it', async () => {
	for (const make of ['new', 'moved']) {
		const w = await new World().start();
		await w.app.vault.createFolder('Old');
		await w.app.vault.rename(w.app.vault.getAbstractFileByPath('2ofMe/People')!, '2ofMe/Friends');
		await settle();
		if (make === 'new') await w.app.vault.createFolder('2ofMe/People');
		else await w.app.vault.rename(w.app.vault.getAbstractFileByPath('Old')!, '2ofMe/People');
		await w.app.vault.modify(w.file(LIST), w.file(LIST).content.replace('2ofMe/Friends', '2ofMe/People'));
		await w.app.vault.rename(w.app.vault.getAbstractFileByPath('2ofMe/People')!, 'Archive');
		await w.sync();
		assert.equal(shown(w), 'file.inFolder("2ofMe/People")', make);
	}
});

test('settings come from another device before the folder is renamed here: the list follows once it is', async () => {
	const w = await new World().start();
	await w.arrives({ ...w.data, people: 'Friends' });
	await w.sync();
	const old = w.app.vault.getAbstractFileByPath('2ofMe/Friends');
	if (old) await w.app.vault.delete(old as TFile);
	await w.app.vault.rename(w.app.vault.getAbstractFileByPath('2ofMe/People')!, '2ofMe/Friends');
	await w.sync();
	assert.equal(shown(w), 'file.inFolder("2ofMe/Friends")');
});

test('a filter written over several lines is left as it is', async () => {
	const w = await new World().start();
	const { content } = w.file(LIST);
	const own = `filters:\n  and:\n    - >-\n      file.inFolder("2ofMe/People")\n${content.slice(content.indexOf('properties:'))}`;
	await w.app.vault.modify(w.file(LIST), own);
	await w.app.vault.rename(w.app.vault.getAbstractFileByPath('2ofMe/People')!, '2ofMe/Friends');
	await settle();
	assert.equal(w.file(LIST).content, own);
});

test('a photo refused as gone leaves an open list at once, while another is still on its way', async () => {
	const w = await withPhotos();
	const { faces } = w.list();
	await faces();
	w.server.people = [{ ...DANA, photo: 9 }, person('omar-haddad', { photo: 9 }), person('lena-berg')];
	w.server.photos.delete('dana-ortiz');
	const real = w.server.answer.bind(w.server);
	let go = () => {};
	w.server.answer = async (r) => {
		const answer = await real(r);
		if (r.url.includes('omar-haddad/photo')) await new Promise<void>((done) => (go = done));
		return answer;
	};
	await w.plugin.sync();
	await settle();
	assert.equal((await faces())['Dana Ortiz'], 'DO');
	go();
	await settle();
});

test('Disconnect is done while something still holds the photos open, and they go once it lets go', async () => {
	const w = await withPhotos();
	const name = w.device.photos;
	const held = indexedDB.open(name);
	await settle();
	await w.plugin.disconnect();
	await settle();
	assert.equal(w.plugin.api.connected, false);
	assert.ok(storage.has(name));
	held.result.close();
	await settle();
	assert.equal(storage.has(name), false);
	assert.deepEqual(w.device.photosToDelete, []);
});

test('a change of account that could not be saved: the photos of the first account are still there, offline', async () => {
	const w = await withPhotos();
	await w.close();
	w.app.dataJson = JSON.stringify({ ...w.data, account: 'mark-of-blake', peopleNotes: {} });
	await w.open();
	w.server.account = 'mark-of-blake';
	const { saveData } = w.plugin;
	w.plugin.saveData = () => Promise.reject(new Error('No room left'));
	await w.signIn();
	w.plugin.saveData = saveData;
	assert.equal(w.device.account, 'mark-of-alex');
	assert.deepEqual(w.photos, { 'dana-ortiz': 7, 'omar-haddad': 3 });
});

test('uninstalled, then connected with another account: only the photos of that one, offline too', async () => {
	const w = await withPhotos();
	await w.close();
	w.app.dataJson = null;
	await w.open();
	w.server.account = 'mark-of-blake';
	w.server.people = [{ ...DANA, photo: 7 }];
	w.server.photos.set('dana-ortiz', 'the Dana of Blake');
	await w.signIn();
	await w.plugin.makeNotes();
	await settle();
	assert.equal((await w.list().faces())['Dana Ortiz'], 'the Dana of Blake');
	await w.close();
	w.server.online = false;
	await w.open();
	assert.deepEqual(await w.list().faces(), { 'Dana Ortiz': 'the Dana of Blake', 'Omar Haddad': 'OH', 'Lena Berg': 'LB' });
});

test('only a real day is written as one, and a photo changes no row', async () => {
	const w = await withPhotos();
	await w.app.vault.modify(w.file(DANA_NOTE), w.file(DANA_NOTE).content.replace('---\n', '---\nNote: "2026-02-31"\n'));
	const { page, faces } = w.list();
	const cells = () => page.all('tr').find((r) => r.all('twoofme-name')[0]?.text === 'Dana Ortiz')!;
	const row = cells();
	assert.ok(row.all('div').some((c) => c.text === '2026-02-31'));
	assert.ok(row.all('mod-day').some((c) => c.text === day('2026-12-01')));
	w.server.people = w.server.people.map((p) => (p.photo ? { ...p, photo: 20 } : p));
	await w.sync();
	await faces();
	assert.equal(cells(), row);
});

test('thousands of people: a hundred rows at first, then more as the end comes near', async () => {
	const w = new World();
	w.server.people = crowd(250);
	await w.start();
	const { view, page } = w.list();
	assert.equal(page.all('twoofme-who').length, 100);
	view.on.get('scroll')?.();
	assert.equal(page.all('twoofme-who').length, 100, 'not near the end');
	page.clientHeight = 500;
	view.on.get('scroll')?.();
	view.on.get('scroll')?.();
	assert.equal(page.all('twoofme-who').length, 250);
	view.onDataUpdated();
	assert.equal(page.all('twoofme-who').length, 250);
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
