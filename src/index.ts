import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { ImageContent, TextContent } from '@earendil-works/pi-ai';
import {
	type ExtensionAPI,
	type ExtensionContext,
	resizeImage,
} from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { type Feedback, type FeedbackStatus, YellatusClient } from './client.js';
import { ensureConfig } from './config.js';
import { formatDetail, formatList } from './format.js';

const STATUSES = ['open', 'in_progress', 'resolved', 'wont_fix'] as const;
const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

async function connect(
	ctx: ExtensionContext,
	signal: AbortSignal | undefined,
	needProject: boolean,
	project?: string,
) {
	const config = await ensureConfig(ctx, { needProject, projectOverride: project });
	return { config, client: new YellatusClient(config.url, config.apiKey, signal) };
}

function text(value: string): { content: TextContent[]; details: undefined } {
	return { content: [{ type: 'text', text: value }], details: undefined };
}

function safeName(name: string, fallback: string): string {
	const base = basename(name).replace(/[^\w.\- ]/g, '_');
	return base && base !== '.' && base !== '..' ? base : fallback;
}

/** Downloads the screenshot and attachments; images are also returned inline. */
async function collectFiles(client: YellatusClient, f: Feedback) {
	const dir = join(tmpdir(), 'yellatus', safeName(f.id, 'feedback'));
	await mkdir(dir, { recursive: true });
	const sources = [
		...(f.screenshot_url
			? [
					{
						label: 'Screenshot',
						url: f.screenshot_url,
						name: `screenshot-${safeName(f.screenshot_url, 'image')}`,
					},
				]
			: []),
		...f.attachments.map((a) => ({
			label: `Attachment ${a.file_name}`,
			url: a.url,
			name: safeName(a.file_name, a.id),
		})),
	];

	const files: string[] = [];
	const blocks: (TextContent | ImageContent)[] = [];
	for (const source of sources) {
		try {
			const { bytes, mime } = await client.download(source.url);
			const path = join(dir, source.name);
			await writeFile(path, bytes);
			files.push(`${path} (${mime})`);
			if (!IMAGE_MIMES.has(mime)) continue;
			const image = await resizeImage(bytes, mime);
			if (!image) {
				blocks.push({
					type: 'text',
					text: `${source.label}: too large to inline, saved to ${path}`,
				});
				continue;
			}
			const size = image.wasResized
				? ` (resized from ${image.originalWidth}x${image.originalHeight} to ${image.width}x${image.height})`
				: '';
			blocks.push(
				{ type: 'text', text: `${source.label}${size}:` },
				{ type: 'image', data: image.data, mimeType: image.mimeType },
			);
		} catch (error) {
			blocks.push({
				type: 'text',
				text: `${source.label}: download failed: ${(error as Error).message}`,
			});
		}
	}
	return { files, blocks };
}

export default function (pi: ExtensionAPI) {
	pi.registerTool({
		name: 'yellatus_list',
		label: 'YellAtUs list',
		description:
			'List website feedback from YellAtUs (visitor bug reports, change requests, questions left via the embedded widget) for the project mapped to the current repository. ' +
			'Defaults to open + in_progress items, newest first. Returns a compact summary per item (id, type, status, page url, message, CSS selectors, screenshot/attachment/reply counts). ' +
			'Typical flow: yellatus_list → yellatus_get <id> (full details + screenshots) → fix the code → yellatus_reply to tell the reporter → yellatus_set_status resolved.',
		promptSnippet: 'List YellAtUs website feedback for this project',
		parameters: Type.Object({
			project: Type.Optional(
				Type.String({
					description:
						'YellAtUs project id. Defaults to the project configured for this repository.',
				}),
			),
			status: Type.Optional(
				Type.Enum([...STATUSES, 'all'], {
					type: 'string',
					description: 'Status filter. Default: open + in_progress.',
				}),
			),
			type: Type.Optional(
				Type.Enum(['question', 'change', 'bug', 'other'], {
					type: 'string',
					description: 'Feedback type filter.',
				}),
			),
			search: Type.Optional(Type.String({ description: 'Full-text search in messages.' })),
			limit: Type.Optional(
				Type.Integer({ minimum: 1, maximum: 200, description: 'Max items (default 20).' }),
			),
		}),
		async execute(_id, params, signal, _onUpdate, ctx) {
			const { config, client } = await connect(ctx, signal, true, params.project);
			const project = config.project!;
			const limit = Math.min(Math.max(params.limit ?? 20, 1), 200);
			const statuses: (FeedbackStatus | undefined)[] =
				params.status === 'all'
					? [undefined]
					: params.status
						? [params.status]
						: ['open', 'in_progress'];
			const pages = await Promise.all(
				statuses.map((status) =>
					client.list({ project, status, type: params.type, search: params.search, limit }),
				),
			);
			const items = pages
				.flatMap((p) => p.feedbacks)
				.sort((a, b) => b.created_at.localeCompare(a.created_at))
				.slice(0, limit);
			const total = pages.reduce((sum, p) => sum + p.total, 0);
			const filter = params.status === 'all' ? '' : (params.status ?? 'open/in_progress');
			return text(formatList(project, items, total, filter));
		},
	});

	pi.registerTool({
		name: 'yellatus_get',
		label: 'YellAtUs get',
		description:
			'Get one YellAtUs feedback item with everything needed to fix it: message, page url, viewport, user agent, diagnostics (console errors etc.), ' +
			'every annotation (CSS selector, xpath, element, text, box position), replies, and attachments. The screenshot and image attachments are returned inline as images; ' +
			'all files are also saved under the OS temp dir (yellatus/<id>/). Use the CSS selectors and page url to locate the relevant code.',
		promptSnippet: 'Show one YellAtUs feedback item incl. screenshots',
		parameters: Type.Object({
			id: Type.String({ description: 'Feedback id from yellatus_list.' }),
		}),
		async execute(_id, params, signal, _onUpdate, ctx) {
			const { client } = await connect(ctx, signal, false);
			const feedback = await client.get(params.id);
			const { files, blocks } = await collectFiles(client, feedback);
			return {
				content: [{ type: 'text', text: formatDetail(feedback, files) }, ...blocks],
				details: undefined,
			};
		},
	});

	pi.registerTool({
		name: 'yellatus_set_status',
		label: 'YellAtUs status',
		promptSnippet: 'Set the status of a YellAtUs feedback item',
		description:
			'Set the status of a YellAtUs feedback item: open, in_progress (you are working on it), resolved (fixed), wont_fix. ' +
			'Set in_progress when starting work and resolved once the fix is done.',
		parameters: Type.Object({
			id: Type.String({ description: 'Feedback id.' }),
			status: Type.Enum(STATUSES, { type: 'string', description: 'New status.' }),
		}),
		async execute(_id, params, signal, _onUpdate, ctx) {
			const { client } = await connect(ctx, signal, false);
			const feedback = await client.setStatus(params.id, params.status);
			return text(`Feedback ${feedback.id} is now ${feedback.status}.`);
		},
	});

	pi.registerTool({
		name: 'yellatus_reply',
		label: 'YellAtUs reply',
		promptSnippet: 'Reply to a YellAtUs feedback item as admin',
		description:
			'Post an admin reply on a YellAtUs feedback item; the reporter sees it in the website widget. ' +
			'Use it to explain what was fixed or to ask a clarifying question. Write for the website visitor, not for developers.',
		parameters: Type.Object({
			id: Type.String({ description: 'Feedback id.' }),
			message: Type.String({ description: 'Reply text.' }),
		}),
		async execute(_id, params, signal, _onUpdate, ctx) {
			const { config, client } = await connect(ctx, signal, false);
			const reply = await client.reply(params.id, params.message, config.authorName);
			return text(
				`Posted reply ${reply.id} on feedback ${reply.feedback_id} as "${reply.author_name}"${reply.is_admin ? ' (admin)' : ''}.`,
			);
		},
	});

	pi.registerTool({
		name: 'yellatus_delete',
		label: 'YellAtUs delete',
		description:
			'Permanently delete a YellAtUs feedback item (with its replies and files) or a single reply. Requires interactive confirmation by the user; ' +
			'prefer yellatus_set_status (resolved/wont_fix) unless the user asked to delete.',
		parameters: Type.Object({
			kind: Type.Enum(['feedback', 'reply'], { type: 'string', description: 'What to delete.' }),
			id: Type.String({ description: 'Feedback id or reply id.' }),
		}),
		async execute(_id, params, signal, _onUpdate, ctx) {
			if (!ctx.hasUI)
				throw new Error(
					'Refusing to delete: no UI available to confirm. Delete it in the YellAtUs admin inbox instead.',
				);
			const { client } = await connect(ctx, signal, false);
			const confirmed = await ctx.ui.confirm(
				`Delete YellAtUs ${params.kind}?`,
				`Permanently delete ${params.kind} ${params.id}?`,
			);
			if (!confirmed) return text(`Deletion of ${params.kind} ${params.id} cancelled by the user.`);
			if (params.kind === 'feedback') await client.deleteFeedback(params.id);
			else await client.deleteReply(params.id);
			return text(`Deleted ${params.kind} ${params.id}.`);
		},
	});
}
