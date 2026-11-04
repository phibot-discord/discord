import { runInBackground } from "../../../src/background.ts";
import { logger } from "../../../src/logger.ts";
import {
	outgoingAgent,
	outgoingFetch,
	socketTimeouts,
} from "../../../src/outgoing.ts";
import type { ChartTagTreeNode } from "./b30-analysis.ts";
import { loadTagVotes, type TagVotes } from "./chart-tag-votes.ts";
import {
	isProxyHost,
	PHI_CHART_TAG_API,
	PHI_PROXY_KEY,
	PROXY_KEY_HEADER,
} from "./const.ts";

export const CHART_TAG_TIMEOUT_MS = 60_000;
const CHART_TAG_MAX_ATTEMPTS = 4;
/** The attempt keeps running this long after the render gives up, to fill the cache */
export const CHART_TAG_BACKGROUND_MS = 30_000;

type FetchPlan = { timeoutMs: number; attempts: number };
const PATIENT: FetchPlan = {
	timeoutMs: CHART_TAG_TIMEOUT_MS,
	attempts: CHART_TAG_MAX_ATTEMPTS,
};
const ONE_SHOT: FetchPlan = { timeoutMs: CHART_TAG_BACKGROUND_MS, attempts: 1 };

export const chartTagAgent = {
	...socketTimeouts(CHART_TAG_TIMEOUT_MS),
	headersTimeout: CHART_TAG_TIMEOUT_MS,
	bodyTimeout: CHART_TAG_TIMEOUT_MS,
};

const agent = outgoingAgent({
	connections: 8,
	pipelining: 1,
	keepAliveTimeout: 10_000,
	keepAliveMaxTimeout: 30_000,
	...chartTagAgent,
});

class ChartTagTimeoutError extends Error {
	constructor(message = "chart-tag timed out") {
		super(message);
		this.name = "ChartTagTimeoutError";
	}
}

function errCode(err: unknown): string | undefined {
	return err && typeof err === "object" && "code" in err
		? String((err as { code?: unknown }).code || "")
		: undefined;
}

function errChain(err: unknown): string {
	const bits: string[] = [];
	let cur: unknown = err;
	for (let i = 0; i < 5 && cur; i++) {
		if (cur instanceof Error) {
			const code = errCode(cur);
			bits.push(
				[cur.name, cur.message, code]
					.filter((p) => p && p !== "undefined")
					.join(" "),
			);
			cur = cur.cause;
			continue;
		}
		bits.push(String(cur));
		break;
	}
	return bits.join(" <- ") || String(err);
}

export function isChartTagTimeout(err: unknown): boolean {
	let cur: unknown = err;
	for (let i = 0; i < 4 && cur; i++) {
		if (cur instanceof ChartTagTimeoutError) return true;
		if (!(cur instanceof Error)) return false;
		if (
			cur.name === "TimeoutError" ||
			cur.name === "AbortError" ||
			cur.name === "ConnectTimeoutError" ||
			cur.name === "HeadersTimeoutError" ||
			cur.name === "BodyTimeoutError"
		) {
			return true;
		}
		const code = errCode(cur);
		if (code && /TIMEOUT/i.test(code)) return true;
		if (/timeout|timed out|aborted/i.test(cur.message)) return true;
		cur = cur.cause;
	}
	return false;
}

export function isRetryableChartTagNet(err: unknown): boolean {
	if (err instanceof ChartTagTimeoutError) return true;
	let cur: unknown = err;
	for (let i = 0; i < 4 && cur; i++) {
		if (!(cur instanceof Error)) return false;
		const code = errCode(cur) || "";
		if (
			/^(ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|EPIPE|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET)$/i.test(
				code,
			)
		) {
			return true;
		}
		if (cur.name === "TypeError" && /fetch failed/i.test(cur.message)) {
			return true;
		}
		if (isChartTagTimeout(cur)) return true;
		cur = cur.cause;
	}
	return false;
}

export function chartTagUrl(path: string) {
	return `${PHI_CHART_TAG_API}${path}`;
}

export function chartTagRemainMs(
	started: number,
	now = performance.now(),
	total = CHART_TAG_TIMEOUT_MS,
) {
	return Math.max(1_000, Math.floor(total - (now - started)));
}

export type ChartTagJsonFetch = (
	path: string,
	init?: RequestInit,
) => Promise<unknown>;

export function chartTagHeaders(
	url = PHI_CHART_TAG_API,
	proxyKey = PHI_PROXY_KEY,
): Record<string, string> {
	const headers: Record<string, string> = {
		Accept: "application/json",
		"Content-Type": "application/json",
	};
	if (proxyKey && isProxyHost(url)) headers[PROXY_KEY_HEADER] = proxyKey;
	return headers;
}

async function jsonFetch(
	path: string,
	init: RequestInit = {},
	plan: FetchPlan = PATIENT,
) {
	const method = (init.method ?? "GET").toUpperCase();
	const url = chartTagUrl(path);
	const started = performance.now();
	let last: unknown;
	for (let attempt = 1; attempt <= plan.attempts; attempt++) {
		const remain = chartTagRemainMs(started, performance.now(), plan.timeoutMs);
		try {
			const res = await outgoingFetch(url, {
				method,
				body:
					method === "GET" || method === "HEAD"
						? undefined
						: typeof init.body === "string"
							? init.body
							: undefined,
				signal: init.signal ?? AbortSignal.timeout(remain),
				headers: chartTagHeaders(url),
				dispatcher: agent,
			});
			const ms = `${Math.round(performance.now() - started)}ms`;
			if (!res.ok) {
				const detail = await res.text().catch(() => "");
				logger.warn(`chart-tag ${method} ${url} ${res.status} ${ms}`);
				throw new Error(
					`chart-tag ${res.status}${detail ? `: ${detail.slice(0, 160)}` : ""}`,
				);
			}
			logger.info(`chart-tag ${method} ${url} ${res.status} ${ms}`);
			// Awaited here so a body cut off mid-stream is retried and classified too
			return await res.json();
		} catch (err) {
			last = err;
			if (err instanceof Error && err.message.startsWith("chart-tag ")) {
				throw err;
			}
			const elapsed = Math.round(performance.now() - started);
			const left = plan.timeoutMs - elapsed;
			const retry =
				attempt < plan.attempts && left > 2_000 && isRetryableChartTagNet(err);
			logger.warn(
				`chart-tag ${method} ${url} fail ${elapsed}ms try ${attempt}${retry ? " retry" : ""} ${errChain(err)}`,
			);
			if (!retry) break;
		}
	}
	if (isChartTagTimeout(last)) throw new ChartTagTimeoutError();
	throw last instanceof Error ? last : new Error(errChain(last));
}

export async function chartTagJsonFetch(path: string, init: RequestInit = {}) {
	return jsonFetch(path, init);
}

/** One attempt, up to CHART_TAG_BACKGROUND_MS; pair it with withChartTagBudget */
export async function chartTagJsonFetchOnce(
	path: string,
	init: RequestInit = {},
) {
	return jsonFetch(path, init, ONE_SHOT);
}

/** Waits at most `budgetMs` for `work`; `work` keeps running to fill the cache */
export async function withChartTagBudget<T>(
	work: Promise<T>,
	budgetMs: number,
	label: string,
): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const over = new Promise<"over">((resolve) => {
		timer = setTimeout(() => resolve("over"), budgetMs);
	});
	try {
		const first = await Promise.race([work.then((value) => ({ value })), over]);
		if (first !== "over") return first.value;
	} finally {
		clearTimeout(timer);
	}
	logger.warn(`chart-tag ${label} over ${budgetMs}ms; finishing in background`);
	runInBackground(work, (err) =>
		logger.warn(
			`chart-tag ${label} background miss: ${err instanceof Error ? err.message : err}`,
		),
	);
	throw new ChartTagTimeoutError(
		`chart-tag ${label} over ${budgetMs}ms budget`,
	);
}

export type ChartTagTreeDeps = {
	load?: () => Promise<TagVotes | undefined>;
};

export async function loadChartTagTree(
	deps: ChartTagTreeDeps = {},
): Promise<ChartTagTreeNode[]> {
	const votes = await (deps.load ?? loadTagVotes)();
	return votes?.tree ?? [];
}
