// Builds each test with the stand-in for Obsidian in place of the real one, then runs them all.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import esbuild from 'esbuild';

const here = import.meta.dirname;
const built = mkdtempSync(path.join(tmpdir(), '2ofme-obsidian-tests-'));
let status = 1;
try {
	await esbuild.build({
		entryPoints: readdirSync(here)
			.filter((name) => name.endsWith('.test.ts'))
			.map((name) => path.join(here, name)),
		alias: { obsidian: path.join(here, 'fake-obsidian.ts') },
		define: { SERVER: JSON.stringify('https://app.get2ofme.com') },
		bundle: true,
		platform: 'node',
		format: 'cjs',
		target: 'node20',
		sourcemap: 'inline',
		outdir: built,
		outExtension: { '.js': '.cjs' },
		logLevel: 'warning',
	});
	const files = readdirSync(built).map((name) => path.join(built, name));
	status = spawnSync(process.execPath, ['--enable-source-maps', '--disable-warning=ExperimentalWarning', '--test', '--test-reporter=spec', ...files], { stdio: 'inherit' }).status ?? 1;
} finally {
	rmSync(built, { recursive: true, force: true });
}
process.exit(status);
