export type FeedbackStatus = 'open' | 'in_progress' | 'resolved' | 'wont_fix';
export type FeedbackType = 'question' | 'change' | 'bug' | 'other';

export interface Annotation {
	id: string;
	css_selector: string;
	xpath: string;
	text_snippet: string;
	element_tag: string;
	element_id: string | null;
	x_pct: number;
	y_pct: number;
	w_pct: number;
	h_pct: number;
	viewport_w: number;
	viewport_h: number;
}

export interface Reply {
	id: string;
	feedback_id: string;
	message: string;
	author_name: string;
	author_email: string;
	is_admin: boolean;
	created_at: string;
}

export interface Attachment {
	id: string;
	file_name: string;
	mime: string;
	url: string;
}

export interface Feedback {
	id: string;
	project: string;
	type: FeedbackType;
	message: string;
	status: FeedbackStatus;
	url: string;
	screenshot_url: string | null;
	screenshot_region: unknown;
	diagnostics?: unknown;
	viewport: string;
	user_agent: string;
	author_name: string;
	author_email: string;
	resolved_at: string | null;
	created_at: string;
	updated_at: string;
	annotations: Annotation[];
	replies: Reply[];
	attachments: Attachment[];
}

export interface FeedbackPage {
	feedbacks: Feedback[];
	total: number;
	page: number;
	limit: number;
}

export interface ListQuery {
	project: string;
	status?: FeedbackStatus;
	type?: string;
	search?: string;
	page?: number;
	limit?: number;
}

/** Thin wrapper around the YellAtUs admin REST API (Bearer auth, no Origin header). */
export class YellatusClient {
	constructor(
		readonly baseUrl: string,
		private readonly apiKey: string,
		private readonly signal?: AbortSignal,
	) {}

	/** Absolute URL for a server path or an already-absolute URL. */
	resolve(url: string): string {
		if (/^https?:\/\//i.test(url)) return url;
		return `${this.baseUrl}${url.startsWith('/') ? '' : '/'}${url}`;
	}

	private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
		const headers: Record<string, string> = {
			Authorization: `Bearer ${this.apiKey}`,
			Accept: 'application/json',
		};
		if (body !== undefined) headers['Content-Type'] = 'application/json';
		const response = await fetch(this.resolve(path), {
			method,
			headers,
			body: body === undefined ? undefined : JSON.stringify(body),
			signal: this.signal,
		});
		const text = await response.text();
		if (!response.ok) {
			throw new Error(
				`YellAtUs ${method} ${path} failed: HTTP ${response.status} ${response.statusText}\n${text}`,
			);
		}
		return (text ? JSON.parse(text) : undefined) as T;
	}

	list(query: ListQuery): Promise<FeedbackPage> {
		const params = new URLSearchParams();
		for (const [key, value] of Object.entries(query)) {
			if (value !== undefined && value !== '') params.set(key, String(value));
		}
		return this.request('GET', `/api/feedback?${params}`);
	}

	get(id: string): Promise<Feedback> {
		return this.request('GET', `/api/feedback/${encodeURIComponent(id)}`);
	}

	setStatus(id: string, status: FeedbackStatus): Promise<Feedback> {
		return this.request('PATCH', `/api/feedback/${encodeURIComponent(id)}`, { status });
	}

	reply(id: string, message: string, authorName: string): Promise<Reply> {
		return this.request('POST', `/api/feedback/${encodeURIComponent(id)}/replies`, {
			client_id: crypto.randomUUID(),
			message,
			author_name: authorName,
			author_email: '',
		});
	}

	deleteFeedback(id: string): Promise<unknown> {
		return this.request('DELETE', `/api/feedback/${encodeURIComponent(id)}`);
	}

	deleteReply(id: string): Promise<unknown> {
		return this.request('DELETE', `/api/replies/${encodeURIComponent(id)}`);
	}

	/** Downloads a screenshot/attachment. Files are public, so no auth header is sent. */
	async download(url: string): Promise<{ bytes: Uint8Array; mime: string }> {
		const response = await fetch(this.resolve(url), { signal: this.signal });
		if (!response.ok) {
			throw new Error(
				`YellAtUs GET ${url} failed: HTTP ${response.status} ${response.statusText}\n${await response.text()}`,
			);
		}
		const mime =
			response.headers.get('content-type')?.split(';')[0]?.trim() ?? 'application/octet-stream';
		return { bytes: new Uint8Array(await response.arrayBuffer()), mime };
	}
}
