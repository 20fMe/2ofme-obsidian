// What Obsidian needs to agree before a release installs.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (name: string) => JSON.parse(readFileSync(name, 'utf8')) as Record<string, string>;

test('the version is the same everywhere, and says which Obsidian it needs', () => {
	const manifest = read('manifest.json');
	assert.equal(read('package.json').version, manifest.version);
	assert.equal(read('versions.json')[manifest.version ?? ''], manifest.minAppVersion);
	// Set when a release is built: Obsidian finds it by a tag that is the version, without a v.
	if (process.env.RELEASE_TAG) assert.equal(process.env.RELEASE_TAG, manifest.version);
});

test('it talks to 2ofMe only, and what is released is what these tests saw', () => {
	const released = process.env.RELEASE_TAG ? readFileSync('main.js', 'utf8') : null;
	// Even built where a developer's own server is set.
	execFileSync(process.execPath, ['esbuild.config.mjs', 'production'], { env: { ...process.env, TWOOFME_SERVER: 'https://elsewhere.example' }, stdio: 'ignore' });
	assert.deepEqual([...new Set(readFileSync('main.js', 'utf8').match(/https?:\/\/[^/\s'"`]+/g))], ['https://app.get2ofme.com']);
	if (released !== null) assert.equal(readFileSync('main.js', 'utf8'), released);
});
