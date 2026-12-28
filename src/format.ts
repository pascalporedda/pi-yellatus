import type { Feedback } from './client.js';

export function truncate(text: string, max: number): string {
	const flat = text.replace(/\s+/g, ' ').trim();
	return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export function formatListItem(f: Feedback): string {
	const selectors = f.annotations.map((a) => a.css_selector).join(', ') || '-';
	return [
		`- ${f.id} [${f.type}/${f.status}] ${f.created_at}`,
		`  url: ${f.url}`,
		`  message: ${truncate(f.message, 200)}`,
		`  selectors: ${selectors}`,
		`  screenshot: ${f.screenshot_url ? 'yes' : 'no'}, attachments: ${f.attachments.length}, replies: ${f.replies.length}`,
	].join('\n');
}

export function formatList(
	project: string,
	items: Feedback[],
	total: number,
	filter: string,
): string {
	const label = filter ? `${filter} feedback` : 'feedback';
	if (items.length === 0) return `No ${label} for project "${project}".`;
	const header = `${items.length} of ${total} ${label} item(s) for project "${project}" (newest first):`;
	return [header, ...items.map(formatListItem)].join('\n');
}

function json(value: unknown): string {
	return JSON.stringify(value, null, 2);
}

export function formatDetail(f: Feedback, files: string[] = []): string {
	const lines = [
		`Feedback ${f.id}`,
		`project: ${f.project}`,
		`type: ${f.type}`,
		`status: ${f.status}${f.resolved_at ? ` (resolved_at ${f.resolved_at})` : ''}`,
		`created_at: ${f.created_at}, updated_at: ${f.updated_at}`,
		`author: ${[f.author_name, f.author_email].filter(Boolean).join(' ') || 'anonymous'}`,
		`page url: ${f.url}`,
		`viewport: ${f.viewport}`,
		`user_agent: ${f.user_agent || '-'}`,
		'',
		'message:',
		f.message,
	];

	lines.push('', `annotations (${f.annotations.length}):`);
	f.annotations.forEach((a, i) => {
		lines.push(
			`${i + 1}. selector: ${a.css_selector}`,
			`   xpath: ${a.xpath}`,
			`   element: <${a.element_tag}>${a.element_id ? ` id="${a.element_id}"` : ''}`,
			`   text: ${a.text_snippet ? truncate(a.text_snippet, 300) : '-'}`,
			`   box: x ${a.x_pct}% y ${a.y_pct}% w ${a.w_pct}% h ${a.h_pct}% of ${a.viewport_w}x${a.viewport_h} viewport`,
		);
	});

	lines.push('', `screenshot: ${f.screenshot_url ?? 'none'}`);
	if (f.screenshot_region != null) lines.push(`screenshot_region: ${json(f.screenshot_region)}`);
	if (f.diagnostics != null) lines.push('', 'diagnostics:', json(f.diagnostics));

	lines.push('', `attachments (${f.attachments.length}):`);
	for (const a of f.attachments) lines.push(`- ${a.file_name} (${a.mime}) ${a.url}`);

	lines.push('', `replies (${f.replies.length}):`);
	for (const r of f.replies) {
		const who = r.author_name || r.author_email || 'anonymous';
		lines.push(
			`- ${r.created_at} ${who}${r.is_admin ? ' [admin]' : ''} (reply id ${r.id}):`,
			`  ${r.message.replace(/\n/g, '\n  ')}`,
		);
	}

	if (files.length > 0) lines.push('', 'downloaded files:', ...files.map((p) => `- ${p}`));
	return lines.join('\n');
}
