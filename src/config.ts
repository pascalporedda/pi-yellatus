import { execFile } from 'node:child_process';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import type { ExtensionContext } from '@earendil-works/pi-coding-agent';

export interface YellatusConfigFile {
	url?: string;
	apiKey?: string;
	/** Author name shown on replies posted by the agent. */
	authorName?: string;
	folders?: Record<string, { project?: string }>;
}

export interface ResolvedConfig {
	url?: string;
	apiKey?: string;
	project?: string;
	authorName: string;
}

export const DEFAULT_AUTHOR = 'pi';

/** `<agent dir>/yellatus.json`, honouring PI_CODING_AGENT_DIR like pi itself. */
export function configPath(env: NodeJS.ProcessEnv = process.env): string {
	const dir = env.PI_CODING_AGENT_DIR;
	if (dir)
		return join(
			dir === '~' || dir.startsWith('~/') ? homedir() + dir.slice(1) : dir,
			'yellatus.json',
		);
	return join(homedir(), '.pi', 'agent', 'yellatus.json');
}

export async function readConfigFile(path: string): Promise<YellatusConfigFile> {
	let raw: string;
	try {
		raw = await readFile(path, 'utf8');
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
		throw error;
	}
	try {
		return JSON.parse(raw) as YellatusConfigFile;
	} catch (error) {
		throw new Error(`Invalid JSON in ${path}: ${(error as Error).message}`);
	}
}

export async function writeConfigFile(path: string, config: YellatusConfigFile): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
	await writeFile(path, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
	await chmod(path, 0o600);
}

/** Git root of `cwd`, or `cwd` itself outside a repository. */
export async function folderKey(cwd: string): Promise<string> {
	try {
		const { stdout } = await promisify(execFile)('git', ['rev-parse', '--show-toplevel'], { cwd });
		return stdout.trim() || cwd;
	} catch {
		return cwd;
	}
}

export function resolveConfig(
	file: YellatusConfigFile,
	env: NodeJS.ProcessEnv,
	folder: string,
	projectOverride?: string,
): ResolvedConfig {
	const url = env.YELLATUS_URL || file.url;
	return {
		url: url ? url.replace(/\/+$/, '') : undefined,
		apiKey: env.YELLATUS_API_KEY || file.apiKey,
		project: projectOverride || file.folders?.[folder]?.project,
		authorName: file.authorName || DEFAULT_AUTHOR,
	};
}

/** Merges prompted values into the file config without touching other folders. */
export function mergeConfig(
	file: YellatusConfigFile,
	folder: string,
	update: { url?: string; apiKey?: string; project?: string },
): YellatusConfigFile {
	const next: YellatusConfigFile = { ...file, folders: { ...file.folders } };
	if (update.url) next.url = update.url;
	if (update.apiKey) next.apiKey = update.apiKey;
	if (update.project) next.folders![folder] = { ...next.folders![folder], project: update.project };
	return next;
}

export function setupHelp(path: string, folder: string): string {
	return [
		`YellAtUs is not configured. Create ${path} (chmod 600):`,
		JSON.stringify(
			{
				url: 'https://feedback.example.com',
				apiKey: '<API_KEY>',
				folders: { [folder]: { project: '<project>' } },
			},
			null,
			2,
		),
		'or set YELLATUS_URL / YELLATUS_API_KEY and pass `project` to the tool.',
	].join('\n');
}

export type Resolved = Required<Pick<ResolvedConfig, 'url' | 'apiKey'>> & ResolvedConfig;

/**
 * Resolves url/apiKey (and project when `needProject`). Missing values are
 * asked for via the pi UI and saved to the config file; without a UI this
 * throws with setup instructions.
 */
export async function ensureConfig(
	ctx: Pick<ExtensionContext, 'cwd' | 'hasUI' | 'ui'>,
	opts: { needProject: boolean; projectOverride?: string; env?: NodeJS.ProcessEnv },
): Promise<Resolved> {
	const env = opts.env ?? process.env;
	const path = configPath(env);
	const folder = await folderKey(ctx.cwd);
	const file = await readConfigFile(path);
	const resolved = resolveConfig(file, env, folder, opts.projectOverride);

	const missing = !resolved.url || !resolved.apiKey || (opts.needProject && !resolved.project);
	if (!missing) return resolved as Resolved;
	if (!ctx.hasUI) throw new Error(setupHelp(path, folder));

	const ask = async (title: string, placeholder: string): Promise<string> => {
		const value = (await ctx.ui.input(title, placeholder))?.trim();
		if (!value) throw new Error(`YellAtUs setup cancelled.\n${setupHelp(path, folder)}`);
		return value;
	};
	const update: { url?: string; apiKey?: string; project?: string } = {};
	if (!resolved.url)
		update.url = (await ask('YellAtUs URL', 'https://feedback.example.com')).replace(/\/+$/, '');
	if (!resolved.apiKey) update.apiKey = await ask('YellAtUs API key', 'admin API key');
	if (opts.needProject && !resolved.project)
		update.project = await ask(`YellAtUs project for ${folder}`, 'project id');

	// Re-read so a concurrent edit to the file is not lost.
	await writeConfigFile(path, mergeConfig(await readConfigFile(path), folder, update));
	ctx.ui.notify(`Saved YellAtUs config to ${path}`, 'info');
	return { ...resolved, ...update } as Resolved;
}
