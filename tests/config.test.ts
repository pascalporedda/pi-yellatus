import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import { configPath, ensureConfig, mergeConfig, resolveConfig } from '../src/config.js';

describe('configPath', () => {
	it('uses PI_CODING_AGENT_DIR when set', () => {
		expect(configPath({ PI_CODING_AGENT_DIR: '/tmp/agent' })).toBe('/tmp/agent/yellatus.json');
		expect(configPath({})).toMatch(/\.pi\/agent\/yellatus\.json$/);
	});
});

describe('resolveConfig', () => {
	const file = {
		url: 'https://file.example/',
		apiKey: 'file-key',
		folders: { '/repo': { project: 'site' } },
	};

	it('reads url, key and folder project from the file', () => {
		expect(resolveConfig(file, {}, '/repo')).toEqual({
			url: 'https://file.example',
			apiKey: 'file-key',
			project: 'site',
			authorName: 'pi',
		});
	});

	it('lets env override url/apiKey and the param override project', () => {
		const env = { YELLATUS_URL: 'http://localhost:7300', YELLATUS_API_KEY: 'env-key' };
		expect(resolveConfig(file, env, '/repo', 'other')).toMatchObject({
			url: 'http://localhost:7300',
			apiKey: 'env-key',
			project: 'other',
		});
	});

	it('leaves the project empty for unknown folders', () => {
		expect(resolveConfig(file, {}, '/elsewhere').project).toBeUndefined();
	});
});

describe('mergeConfig', () => {
	it('keeps other folders and fields', () => {
		const merged = mergeConfig({ apiKey: 'k', folders: { '/a': { project: 'a' } } }, '/b', {
			project: 'b',
		});
		expect(merged).toEqual({
			apiKey: 'k',
			folders: { '/a': { project: 'a' }, '/b': { project: 'b' } },
		});
	});
});

describe('ensureConfig', () => {
	let dir: string;
	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), 'pi-yellatus-test-'));
	});
	afterEach(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	const ui = (answers: string[]) => ({
		input: async () => answers.shift(),
		notify: () => {},
	});

	it('throws setup help without UI', async () => {
		const ctx = { cwd: dir, hasUI: false, ui: ui([]) } as never;
		await expect(
			ensureConfig(ctx, { needProject: true, env: { PI_CODING_AGENT_DIR: dir } }),
		).rejects.toThrow(/not configured/);
	});

	it('prompts for missing values and saves them with mode 600', async () => {
		const ctx = { cwd: dir, hasUI: true, ui: ui(['http://host/', 'secret', 'proj']) } as never;
		const config = await ensureConfig(ctx, {
			needProject: true,
			env: { PI_CODING_AGENT_DIR: dir },
		});
		expect(config).toMatchObject({ url: 'http://host', apiKey: 'secret', project: 'proj' });

		const path = join(dir, 'yellatus.json');
		const saved = JSON.parse(await readFile(path, 'utf8'));
		expect(saved.url).toBe('http://host');
		expect(saved.apiKey).toBe('secret');
		expect(Object.values(saved.folders)).toEqual([{ project: 'proj' }]);
		expect((await stat(path)).mode & 0o777).toBe(0o600);
	});

	it('does not prompt or save when env and override cover everything', async () => {
		const ctx = { cwd: dir, hasUI: false, ui: ui([]) } as never;
		const env = { PI_CODING_AGENT_DIR: dir, YELLATUS_URL: 'http://x', YELLATUS_API_KEY: 'k' };
		const config = await ensureConfig(ctx, { needProject: true, projectOverride: 'p', env });
		expect(config.project).toBe('p');
		await expect(stat(join(dir, 'yellatus.json'))).rejects.toThrow();
	});
});
