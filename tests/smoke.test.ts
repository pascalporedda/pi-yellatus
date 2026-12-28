/**
 * Integration smoke test against a running YellAtUs server. Skipped unless
 * YELLATUS_SMOKE_URL and YELLATUS_SMOKE_KEY are set, e.g.
 *
 *   YELLATUS_SMOKE_URL=http://localhost:7300 YELLATUS_SMOKE_KEY=dev-api-key-0123456789 vp test run
 *
 * Uses a temporary PI_CODING_AGENT_DIR so the real config is never touched.
 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import extension from '../src/index.js';

const URL = process.env.YELLATUS_SMOKE_URL;
const KEY = process.env.YELLATUS_SMOKE_KEY;
const PNG =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PDF = `data:application/pdf;base64,${Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64')}`;

type Tool = {
	name: string;
	execute: (
		...args: unknown[]
	) => Promise<{ content: { type: string; text?: string; mimeType?: string }[] }>;
};

describe.skipIf(!URL || !KEY)('smoke: tools against a live YellAtUs', () => {
	const tools = new Map<string, Tool>();
	extension({ registerTool: (tool: Tool) => tools.set(tool.name, tool) } as never);
	const project = `pi-smoke-${Date.now()}`;
	let dir: string;
	let feedbackId: string;
	const answers: string[] = [];
	const ui = { input: async () => answers.shift(), confirm: async () => true, notify: () => {} };
	const ctx = () => ({ cwd: dir, hasUI: true, ui });
	const run = (name: string, params: object, context: object = ctx()) => {
		const tool = tools.get(name);
		assert(tool);
		return tool.execute('call', params, undefined, undefined, context);
	};
	const textOf = (result: Awaited<ReturnType<typeof run>>) =>
		result.content.map((c) => c.text ?? `[${c.type} ${c.mimeType}]`).join('\n');

	beforeAll(async () => {
		dir = await mkdtemp(join(tmpdir(), 'pi-yellatus-smoke-'));
		process.env.PI_CODING_AGENT_DIR = dir;
		delete process.env.YELLATUS_URL;
		delete process.env.YELLATUS_API_KEY;
		const response = await fetch(`${URL}/api/feedback`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				project,
				type: 'bug',
				message: 'Der Button funktioniert nicht',
				url: 'https://example.com/pricing',
				viewport: '1440x900',
				author_name: 'Smoke',
				author_email: 'smoke@example.com',
				client_id: crypto.randomUUID(),
				screenshot_data_url: PNG,
				diagnostics: { console: ['TypeError: x is undefined'] },
				attachments: [
					{ file_name: 'extra.png', data_url: PNG },
					{ file_name: 'spec.pdf', data_url: PDF },
				],
				annotations: [
					{
						css_selector: '#buy-button',
						xpath: '/html/body/main/button[1]',
						text_snippet: 'Jetzt kaufen',
						element_tag: 'button',
						x_pct: 10,
						y_pct: 20,
						w_pct: 50,
						h_pct: 30,
						viewport_w: 1440,
						viewport_h: 900,
					},
				],
			}),
		});
		expect(response.status).toBe(201);
		feedbackId = ((await response.json()) as { id: string }).id;
	});

	afterAll(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	it('fails with setup help without UI', async () => {
		await expect(run('yellatus_list', {}, { cwd: dir, hasUI: false, ui })).rejects.toThrow(
			/not configured/,
		);
	});

	it('prompts for config, saves it, and lists open feedback', async () => {
		assert(URL && KEY);
		answers.push(URL, KEY, project);
		const out = textOf(await run('yellatus_list', {}));
		expect(out).toContain(feedbackId);
		expect(out).toContain('selectors: #buy-button');
		expect(out).toContain('screenshot: yes, attachments: 2, replies: 0');
		const saved = JSON.parse(await readFile(join(dir, 'yellatus.json'), 'utf8'));
		expect(saved).toMatchObject({ url: URL, apiKey: KEY });
		console.log(out);
	});

	it('gets details with inline images and downloaded pdf', async () => {
		const result = await run('yellatus_get', { id: feedbackId });
		const out = textOf(result);
		console.log(out);
		expect(result.content.filter((c) => c.type === 'image')).toHaveLength(2);
		expect(out).toContain('TypeError: x is undefined');
		expect(out).toMatch(/yellatus\/.+\/spec\.pdf \(application\/pdf\)/);
	});

	it('sets status, replies, and deletes', async () => {
		expect(
			textOf(await run('yellatus_set_status', { id: feedbackId, status: 'in_progress' })),
		).toContain('in_progress');
		const replied = textOf(
			await run('yellatus_reply', { id: feedbackId, message: 'Fixed, thanks!' }),
		);
		expect(replied).toContain('(admin)');
		const replyId = /Posted reply (\S+)/.exec(replied)?.[1];
		assert(replyId);

		const listed = textOf(await run('yellatus_list', { status: 'in_progress' }));
		expect(listed).toContain('replies: 1');
		await expect(
			run('yellatus_list', { status: 'all', project: 'does-not-exist' }),
		).resolves.toBeDefined();

		await expect(
			run('yellatus_delete', { kind: 'reply', id: replyId }, { cwd: dir, hasUI: false, ui }),
		).rejects.toThrow(/Refusing/);
		expect(textOf(await run('yellatus_delete', { kind: 'reply', id: replyId }))).toContain(
			'Deleted reply',
		);
		expect(
			textOf(await run('yellatus_set_status', { id: feedbackId, status: 'resolved' })),
		).toContain('resolved');
		expect(textOf(await run('yellatus_delete', { kind: 'feedback', id: feedbackId }))).toContain(
			'Deleted feedback',
		);
		await expect(run('yellatus_get', { id: feedbackId })).rejects.toThrow(/HTTP 404/);
	});
});
