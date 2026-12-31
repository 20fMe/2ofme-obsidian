// What the plugin writes in the vault, and what it never touches.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACME, ACME_NOTE, crowd, DANA, DANA_NOTE, HOUR, MINUTE, pass, person, World } from './world';

test('makes one note per person and per company, with their details', async () => {
	const w = await new World().start();
	assert.deepEqual(w.paths(), [ACME_NOTE, DANA_NOTE]);
	assert.deepEqual(w.properties(DANA_NOTE), {
		Job: 'Head of Sales',
		Company: '[[Acme]]',
		Email: 'dana@acme.example',
		Phone: '+1 555 0100',
		LinkedIn: 'https://www.linkedin.com/in/dana-made-up',
		'Last talked': '2026-12-01',
		'2ofMe ID': 'dana-ortiz',
	});
	assert.deepEqual(w.properties(ACME_NOTE), {
		Website: 'https://acme.example',
		Industry: 'Tools',
		Size: '51-200',
		People: ['[[Dana Ortiz]]'],
		'2ofMe ID': 'acme.example',
	});
});

test('writes nothing in the vault before the person asks for notes', async () => {
	const w = await new World().open();
	await w.signIn();
	await pass(3 * HOUR);
	assert.deepEqual(w.paths(), []);
	assert.equal(w.app.vault.getAllFolders().length, 0);
});

for (const [what, text] of Object.entries({
	'plain text': 'Moving to Denver in March.\nWants an intro to Priya.\n',
	'a line of dashes': 'Before\n\n---\n\nAfter\n---\nJob: not a Property\n---\n',
	'Windows line ends': 'One\r\nTwo\r\n',
	'code and links': '```yaml\n---\nEmail: x\n---\n```\n[[Acme]] #tag ^block\n',
	'blank lines at both ends': '\n\n  indented\n\n\n',
	'other alphabets and emoji': 'Приве́т 田中 🎉\u200d',
})) {
	test(`an update never changes what the person wrote: ${what}`, async () => {
		const w = await new World().start();
		await w.write(DANA_NOTE, text);
		w.server.people = [{ ...DANA, role: 'Chief Revenue Officer', phones: [] }];
		await w.sync();
		const { content } = w.file(DANA_NOTE);
		assert.equal(content.slice(content.indexOf('---\n', 4) + 4), text);
		assert.equal(w.properties(DANA_NOTE).Job, 'Chief Revenue Officer');
	});
}

test("the person's own Properties stay, also with a name the plugin uses", async () => {
	const w = new World();
	w.server.people = [{ ...DANA, phones: [] }];
	await w.start();
	const file = w.file(DANA_NOTE);
	await w.app.fileManager.processFrontMatter(file, (has) => Object.assign(has, { Birthday: 'May 3', Phone: 'ask her sister' }));
	w.server.people = [{ ...DANA, phones: [], role: 'CEO' }];
	await w.sync();
	assert.equal(w.properties(DANA_NOTE).Birthday, 'May 3');
	assert.equal(w.properties(DANA_NOTE).Phone, 'ask her sister');
	assert.equal(w.properties(DANA_NOTE).Job, 'CEO');
});

test('a detail 2ofMe no longer has goes from the note', async () => {
	const w = await new World().start();
	w.server.people = [{ ...DANA, phones: [], company: null, companyId: null }];
	await w.sync();
	assert.equal('Phone' in w.properties(DANA_NOTE), false);
	assert.equal('Company' in w.properties(DANA_NOTE), false);
	assert.equal(w.properties(DANA_NOTE).Email, 'dana@acme.example');
});

test('a sync with nothing new changes no file', async () => {
	const w = await new World().start();
	const before = [DANA_NOTE, ACME_NOTE].map((path) => ({ content: w.file(path).content, mtime: w.file(path).stat.mtime }));
	await pass(5 * HOUR);
	await w.sync();
	assert.deepEqual([DANA_NOTE, ACME_NOTE].map((path) => ({ content: w.file(path).content, mtime: w.file(path).stat.mtime })), before);
});

test("notes that were there before are left alone, whatever their name", async () => {
	const w = new World();
	await w.app.vault.createFolder('2ofMe');
	await w.app.vault.createFolder('2ofMe/People');
	await w.app.vault.create('2ofMe/People/dana ortiz.md', 'My own note');
	await w.app.vault.create('Dana Ortiz.md', '---\n2ofMe ID: dana-ortiz\n---\nOutside the folder');
	await w.start();
	await pass(3 * HOUR);
	assert.equal(w.file('2ofMe/People/dana ortiz.md').content, 'My own note');
	assert.equal(w.file('Dana Ortiz.md').content, '---\n2ofMe ID: dana-ortiz\n---\nOutside the folder');
	assert.equal(w.properties('2ofMe/People/Dana Ortiz 2.md')['2ofMe ID'], 'dana-ortiz');
	assert.equal(w.server.notes.size, 0);
});

test('two people with one name get a note each', async () => {
	const w = new World();
	w.server.people = [person('sam-lee-1', { name: 'Sam Lee' }), person('sam-lee-2', { name: 'sam lee' })];
	await w.start();
	assert.deepEqual(
		w.paths().filter((p) => p.includes('People')).map((p) => [p, w.properties(p)['2ofMe ID']]),
		[
			['2ofMe/People/Sam Lee.md', 'sam-lee-1'],
			['2ofMe/People/sam lee 2.md', 'sam-lee-2'],
		],
	);
});

test('a name never leads out of the folder, nor breaks a file name', async () => {
	const w = new World();
	w.server.people = ['../../evil', 'A/B: "C" <d> | e?', '...', '[[x]] #y ^z', 'n'.repeat(400), '\\\\server\\share'].map((name, i) => person(`p-${i}`, { name }));
	w.server.companies = [];
	await w.start();
	assert.equal(w.paths().length, 6);
	for (const path of w.paths()) {
		assert.match(path, /^2ofMe\/People\/[^\\/:*?"<>|#^[\]]+\.md$/);
		assert.ok(path.length < 200);
	}
	assert.ok(w.paths().includes('2ofMe/People/No name.md'));
});

test('a value from 2ofMe stays one value, whatever is in it', async () => {
	const w = new World();
	const role = 'CEO\n---\nEmail: "x"\n2ofMe ID: someone-else';
	w.server.people = [{ ...DANA, role }];
	await w.start();
	assert.equal(w.properties(DANA_NOTE).Job, role);
	assert.equal(w.properties(DANA_NOTE)['2ofMe ID'], 'dana-ortiz');
});

test('a note with broken Properties is left as it is, and everyone else is still updated', async () => {
	const w = new World();
	w.server.people = [DANA, person('priya-shah')];
	await w.start();
	const broken = '---\nJob: [unclosed\n2ofMe ID: dana-ortiz\n---\nMy words';
	await w.app.vault.modify(w.file(DANA_NOTE), broken);
	w.server.people = [{ ...DANA, role: 'CEO' }, person('priya-shah', { role: 'Investor' })];
	await w.sync();
	assert.equal(w.file(DANA_NOTE).content, broken);
	assert.equal(w.properties('2ofMe/People/Priya Shah.md').Job, 'Investor');
	w.app.show(w.file(DANA_NOTE));
	await pass(MINUTE);
	assert.equal(w.server.notes.size, 0); // whose note it is can't be read
	assert.equal(w.status, 'Not sent to 2ofMe');
	assert.equal(w.said.at(-1), "Couldn't update Dana Ortiz. Check the Properties at the top.");
	await w.app.vault.modify(w.file(DANA_NOTE), broken.replace('[unclosed', 'CEO'));
	await pass(5 * MINUTE);
	assert.equal(w.server.notes.get('dana-ortiz'), 'My words');
});

test('someone no longer listed keeps their note, as it was', async () => {
	const w = await new World().start();
	await w.write(DANA_NOTE, 'Mine');
	const { content } = w.file(DANA_NOTE);
	w.server.people = [];
	w.server.companies = [];
	await w.sync();
	await pass(2 * HOUR);
	assert.equal(w.file(DANA_NOTE).content, content);
});

test('a note renamed or moved in the folder is still theirs', async () => {
	const w = await new World().start();
	await w.app.vault.rename(w.file(DANA_NOTE), '2ofMe/People/Dana.md');
	w.server.people = [{ ...DANA, role: 'CEO' }];
	await w.sync();
	assert.deepEqual(w.paths(), [ACME_NOTE, '2ofMe/People/Dana.md']);
	assert.equal(w.properties('2ofMe/People/Dana.md').Job, 'CEO');
	assert.deepEqual(w.properties(ACME_NOTE).People, ['[[Dana]]']);
});

test('notes moved while Obsidian was closed are found, not made twice', async () => {
	const w = await new World().start();
	await w.close();
	await w.app.vault.rename(w.file(DANA_NOTE), '2ofMe/People/Dana.md');
	await w.open();
	assert.deepEqual(w.paths(), [ACME_NOTE, '2ofMe/People/Dana.md']);
});

test('a vault that arrives without the plugin settings makes no second note, read by Obsidian or not', async () => {
	const w = await new World().start();
	await w.close();
	w.app.dataJson = null;
	for (const path of w.paths()) w.app.unread.add(path);
	await w.start();
	assert.deepEqual(w.paths(), [ACME_NOTE, DANA_NOTE]);
});

test('a deleted note is not made again by a sync, only when asked', async () => {
	const w = await new World().start();
	await w.delete(DANA_NOTE);
	await pass(3 * HOUR);
	assert.deepEqual(w.paths(), [ACME_NOTE]);
	await w.plugin.makeNotes();
	assert.deepEqual(w.paths(), [ACME_NOTE, DANA_NOTE]);
});

test("someone new gets a note at the next sync", async () => {
	const w = await new World().start();
	w.server.people = [DANA, person('priya-shah')];
	await pass(HOUR);
	assert.ok(w.paths().includes('2ofMe/People/Priya Shah.md'));
});

test('reads every page of people', async () => {
	const w = new World();
	w.server.people = crowd(23);
	w.server.pageSize = 5;
	await w.start();
	assert.equal(w.paths().filter((p) => p.includes('People')).length, 23);
});

test('a connection lost halfway through the pages leaves the notes as they were', async () => {
	const w = await new World().start();
	const { content } = w.file(DANA_NOTE);
	w.server.people = [{ ...DANA, role: 'CEO' }, ...crowd(5)];
	w.server.pageSize = 2;
	w.server.next = [() => null, () => null, () => Promise.reject(new Error('offline'))];
	await w.sync();
	assert.equal(w.file(DANA_NOTE).content, content);
	assert.match(w.said.at(-1) ?? '', /can't be reached/);
	await pass(HOUR);
	assert.equal(w.properties(DANA_NOTE).Job, 'CEO');
});

test('a company note links the people in it, and changes with them', async () => {
	const w = new World();
	w.server.people = [DANA, person('priya-shah', { company: 'Acme', companyId: ACME.company })];
	await w.start();
	assert.deepEqual(w.properties(ACME_NOTE).People, ['[[Dana Ortiz]]', '[[Priya Shah]]']);
	w.server.people = [DANA];
	await w.sync();
	assert.deepEqual(w.properties(ACME_NOTE).People, ['[[Dana Ortiz]]']);
});

test("a value the person wrote stays, when 2ofMe learns one later and when it loses it", async () => {
	const w = new World();
	w.server.people = [{ ...DANA, phones: [] }];
	await w.start();
	await w.app.fileManager.processFrontMatter(w.file(DANA_NOTE), (has) => Object.assign(has, { Phone: 'ask her sister', Job: 'Really the boss' }));
	for (const phones of [['+1 555 0100'], []]) {
		w.server.people = [{ ...DANA, phones, role: 'CEO' }];
		await w.sync();
		assert.equal(w.properties(DANA_NOTE).Phone, 'ask her sister');
		assert.equal(w.properties(DANA_NOTE).Job, 'Really the boss');
	}
	await w.app.fileManager.processFrontMatter(w.file(DANA_NOTE), (has) => delete has.Job);
	await w.sync();
	assert.equal(w.properties(DANA_NOTE).Job, 'CEO'); // taken out, it is 2ofMe's again
});

test("another file at a note's old place is the person's own: never changed, never sent", async () => {
	for (const top of ['', '---\nPrivate: yes\n---\n', '---\n2ofMe ID: someone-else\n---\n']) {
		const w = await new World().start();
		await w.close();
		await w.app.vault.rename(w.file(DANA_NOTE), 'Dana elsewhere.md');
		const mine = await w.app.vault.create(DANA_NOTE, `${top}My diary`);
		await w.open();
		await w.app.vault.modify(mine, `${top}My diary, more`);
		w.server.people = [{ ...DANA, role: 'CEO' }];
		await pass(3 * HOUR);
		await w.sync();
		assert.equal(mine.content, `${top}My diary, more`);
		assert.equal(w.server.notes.size, 0);
	}
});

test('a note moved out of the People folder is the person\'s own: not updated any more', async () => {
	const w = await new World().start();
	await w.app.vault.rename(w.file(DANA_NOTE), 'Dana Ortiz.md');
	const { content } = w.file('Dana Ortiz.md');
	w.server.people = [{ ...DANA, role: 'CEO' }];
	await pass(3 * HOUR);
	assert.equal(w.file('Dana Ortiz.md').content, content);
	assert.deepEqual(w.paths(), [ACME_NOTE, 'Dana Ortiz.md']);
});

test('one note that cannot be written stops none of the others', async () => {
	const w = new World();
	w.server.people = crowd(6);
	const create = w.app.vault.create.bind(w.app.vault);
	w.app.vault.create = (path, content) => (/00[1-5]/.test(path) ? Promise.reject(new Error('EPERM')) : create(path, content));
	await w.start();
	assert.ok(w.paths().includes('2ofMe/People/Person 006.md'));
	assert.equal(w.said.at(-1), "Couldn't update Person 001, Person 002, Person 003 and 2 more. Check the Properties at the top.");
});

test('a company or a list of people the person changed stays theirs', async () => {
	const w = await new World().start();
	const set = (path: string, name: string, value: unknown) =>
		w.app.fileManager.processFrontMatter(w.file(path), (has) => {
			has[name] = value;
		});
	await set(DANA_NOTE, 'Company', '[[Her own firm]]');
	await set(ACME_NOTE, 'People', ['[[Dana Ortiz]]', 'Someone I met']);
	w.server.people = [{ ...DANA, company: 'Globex', companyId: null, role: 'CEO' }, person('priya-shah', { company: 'Acme', companyId: 'acme.example' })];
	await w.sync();
	assert.equal(w.properties(DANA_NOTE).Company, '[[Her own firm]]');
	assert.equal(w.properties(DANA_NOTE).Job, 'CEO');
	assert.deepEqual(w.properties(ACME_NOTE).People, ['[[Dana Ortiz]]', 'Someone I met']);
});

test('links Obsidian updated after a rename are still kept current', async () => {
	const w = await new World().start();
	await w.app.vault.rename(w.file(DANA_NOTE), '2ofMe/People/Dana.md');
	await w.app.fileManager.processFrontMatter(w.file(ACME_NOTE), (has) => {
		has.People = ['[[Dana]]'];
	});
	w.server.people = [{ ...DANA, company: null, companyId: null }];
	await w.sync();
	assert.equal('People' in w.properties(ACME_NOTE), false);
});

test('a value the person wrote that 2ofMe learns too is still theirs', async () => {
	const w = new World();
	w.server.people = [{ ...DANA, phones: [] }];
	await w.start();
	await w.app.fileManager.processFrontMatter(w.file(DANA_NOTE), (has) => {
		has.Phone = '+1 555 0100';
	});
	w.server.people = [DANA];
	await w.sync();
	w.server.people = [{ ...DANA, phones: ['+1 555 0999'] }];
	await w.sync();
	assert.equal(w.properties(DANA_NOTE).Phone, '+1 555 0100');
});

test('a note Obsidian has not read, and that cannot be read, stops none of the others', async () => {
	const w = new World();
	w.server.people = [DANA, person('priya-shah')];
	await w.start();
	const read = w.app.vault.cachedRead.bind(w.app.vault);
	w.app.unread.add(DANA_NOTE);
	w.app.vault.cachedRead = (file) => (file.path === DANA_NOTE ? Promise.reject(new Error('still in iCloud')) : read(file));
	w.server.people = [person('priya-shah', { role: 'CEO' })];
	await w.sync();
	assert.equal(w.properties('2ofMe/People/Priya Shah.md').Job, 'CEO');
	assert.equal(w.data.peopleNotes['dana-ortiz']?.path, DANA_NOTE);
});

test('turned off while notes are being made: it stops there', async () => {
	const w = await new World().open();
	await w.signIn();
	w.server.people = crowd(5);
	const create = w.app.vault.create.bind(w.app.vault);
	let made = 0;
	w.app.vault.create = async (path, content) => {
		if (++made === 2) await w.close();
		return create(path, content);
	};
	await w.plugin.makeNotes();
	assert.equal(made, 2);
});

test('other words on a link to the same note stay', async () => {
	const w = await new World().start();
	await w.app.fileManager.processFrontMatter(w.file(DANA_NOTE), (has) => {
		has.Company = '[[Acme|The big one]]';
	});
	await w.sync();
	assert.equal(w.properties(DANA_NOTE).Company, '[[Acme|The big one]]');
});
