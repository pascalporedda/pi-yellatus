import { describe, expect, it } from 'vite-plus/test';
import type { Feedback } from '../src/client.js';
import { formatDetail, formatList, truncate } from '../src/format.js';

const feedback: Feedback = {
	id: 'f1',
	project: 'site',
	type: 'bug',
	message: 'Button broken\non pricing page',
	status: 'open',
	url: 'https://example.com/pricing',
	screenshot_url: '/screenshots/f1.jpg',
	screenshot_region: { x: 1, y: 2 },
	diagnostics: { errors: ['TypeError'] },
	viewport: '1440x900',
	user_agent: 'UA',
	author_name: 'Pascal',
	author_email: 'p@example.com',
	resolved_at: null,
	created_at: '2026-01-02T10:00:00Z',
	updated_at: '2026-01-02T10:00:00Z',
	annotations: [
		{
			id: 'a1',
			css_selector: '#buy',
			xpath: '/html/body/button',
			text_snippet: 'Buy now',
			element_tag: 'button',
			element_id: 'buy',
			x_pct: 10,
			y_pct: 20,
			w_pct: 30,
			h_pct: 5,
			viewport_w: 1440,
			viewport_h: 900,
		},
	],
	replies: [
		{
			id: 'r1',
			feedback_id: 'f1',
			message: 'Looking into it',
			author_name: 'Team',
			author_email: '',
			is_admin: true,
			created_at: '2026-01-02T11:00:00Z',
		},
	],
	attachments: [
		{ id: 'att1', file_name: 'spec.pdf', mime: 'application/pdf', url: '/screenshots/att1.pdf' },
	],
};

describe('truncate', () => {
	it('flattens whitespace and cuts long text', () => {
		expect(truncate('a\n b', 10)).toBe('a b');
		expect(truncate('x'.repeat(10), 5)).toBe('xxxx…');
	});
});

describe('formatList', () => {
	it('renders a compact item', () => {
		const out = formatList('site', [feedback], 3, 'open/in_progress');
		expect(out).toContain('1 of 3 open/in_progress feedback item(s) for project "site"');
		expect(out).toContain('- f1 [bug/open] 2026-01-02T10:00:00Z');
		expect(out).toContain('message: Button broken on pricing page');
		expect(out).toContain('selectors: #buy');
		expect(out).toContain('screenshot: yes, attachments: 1, replies: 1');
	});

	it('handles an empty list', () => {
		expect(formatList('site', [], 0, '')).toBe('No feedback for project "site".');
	});
});

describe('formatDetail', () => {
	it('includes annotations, diagnostics, replies and files', () => {
		const out = formatDetail(feedback, ['/tmp/yellatus/f1/spec.pdf (application/pdf)']);
		expect(out).toContain('1. selector: #buy');
		expect(out).toContain('element: <button> id="buy"');
		expect(out).toContain('"TypeError"');
		expect(out).toContain('Team [admin] (reply id r1)');
		expect(out).toContain('- spec.pdf (application/pdf) /screenshots/att1.pdf');
		expect(out).toContain('- /tmp/yellatus/f1/spec.pdf (application/pdf)');
	});
});
