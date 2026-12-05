import { AsyncLocalStorage } from "node:async_hooks";
import { logger } from "../../../src/logger.ts";
import {
	errChain,
	errCode,
	isTimeoutError,
	type OutgoingInit,
	outgoingAgent,
	outgoingFetch,
	socketTimeouts,
} from "../../../src/outgoing.ts";
import { PHI_PROXY_KEY, PHI_SYNC_ORIGIN, PROXY_KEY_HEADER } from "./const.ts";

export const TAPAPI_TIMEOUT_MS = 30_000;
export const TAPAPI_SAVE_TIMEOUT_MS = 45_000;
export const TAPAPI_QR_POLL_TIMEOUT_MS = 15_000;
const TAPAPI_MAX_ATTEMPTS = 4;
const TAP_RETRY_METHODS = new Set(["GET", "HEAD", "OPTIONS", "PUT", "DELETE"]);
const TAP_CN_HOST = /(?:^|\.)tapapis\.cn$|(?:^|\.)tapfiles\.cn$/i;
/** The game's save uploads; also proxied, as the CN tap-proxy reaches it */
export const QINIU_HOST = /(?:^|\.)qiniup\.com$/i;
const DEFAULT_TAP_PROXY = `${PHI_SYNC_ORIGIN}/tap-proxy`;

export type TapLoginRegion = {
	clientId: string;
	appKey: string;
	webHost: string;
	apiHost: string;
	lcBase: string;
};

const CN_LOGIN: TapLoginRegion = {
	clientId: "rAK3FfdieFob2Nn8Am",
	appKey: "Qr9AEqtuoSVS3zeD6iVbM4ZC0AtkJcQ89tywVyi0",
	webHost: "https://accounts.tapapis.cn",
	apiHost: "https://open.tapapis.cn",
	lcBase: "https://rak3ffdi.cloud.tds1.tapapis.cn/1.1",
};

const GB_LOGIN: TapLoginRegion = {
	clientId: "kviehleldgxsagpozb",
	appKey: "tG9CTm0LDD736k9HMM9lBZrbeBGRmUkjSfNLDNib",
	webHost: "https://accounts.tapapis.com",
	apiHost: "https://open.tapapis.com",
	lcBase: "https://kviehlel.cloud.ap-sg.tapapis.com/1.1",
};

/** LeanCloud/TapTap app credentials and hosts per region */
export function tapRegion(isGlobal: boolean): TapLoginRegion {
	return isGlobal ? GB_LOGIN : CN_LOGIN;
}

function tapProxyBase(): string {
	const raw = process.env.TAP_PROXY_URL;
	if (raw === "" || raw === "off") return "";
	return (raw || DEFAULT_TAP_PROXY).replace(/\/+$/, "");
}

/** CN TapTap is a direct Chinese IP; this Next host cannot SYN to it */
export function tapCnProxyUrl(url: string | URL): string | undefined {
	const base = tapProxyBase();
	if (!base) return;
	try {
		const host = (typeof url === "string" ? new URL(url) : url).hostname;
		if (!TAP_CN_HOST.test(host) && !QINIU_HOST.test(host)) return;
		return base;
	} catch {
		return;
	}
}

export const tapAgent = {
	...socketTimeouts(TAPAPI_TIMEOUT_MS),
	headersTimeout: TAPAPI_SAVE_TIMEOUT_MS,
	bodyTimeout: TAPAPI_SAVE_TIMEOUT_MS,
};

// tapFetch retries dropped sockets itself; undici only retries 429/5xx here
const agent = outgoingAgent(
	{
		connections: 8,
		pipelining: 1,
		keepAliveTimeout: 10_000,
		keepAliveMaxTimeout: 30_000,
		...tapAgent,
	},
	{ retry: "status" },
);

const externalSafeAgent = outgoingAgent(
	{
		connections: 8,
		pipelining: 1,
		keepAliveTimeout: 10_000,
		keepAliveMaxTimeout: 30_000,
		...tapAgent,
	},
	{ retry: "status", blockPrivateIps: true },
);

const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);
const MAX_SAME_ORIGIN_REDIRECTS = 3;
const MAX_ERROR_BODY_BYTES = 16 * 1024;

async function readTextCapped(
	res: Response,
	maxBytes: number,
): Promise<string> {
	if (!res.body) {
		const text = await res.text().catch(() => "");
		return text.slice(0, maxBytes);
	}
	const reader = res.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			const take = Math.min(value.byteLength, maxBytes - total);
			if (take > 0) {
				chunks.push(
					take === value.byteLength ? value : value.subarray(0, take),
				);
				total += take;
			}
			if (total >= maxBytes) {
				await reader.cancel().catch(() => undefined);
				break;
			}
		}
	} catch {
		await reader.cancel().catch(() => undefined);
	}
	return Buffer.concat(chunks, total).toString("utf8");
}

type TapHttp = (
	url: string | URL,
	init?: Record<string, unknown>,
) => Promise<Response>;

export function tapProxyForwardHeaders(
	url: string | URL,
	init: RequestInit = {},
	proxyKey = PHI_PROXY_KEY,
): Headers {
	const headers = new Headers(init.headers);
	headers.set("x-tap-target", String(url));
	if (proxyKey) headers.set(PROXY_KEY_HEADER, proxyKey);
	const mac = headers.get("authorization");
	if (mac) headers.set("x-tap-authorization", mac);
	return headers;
}

function resolveSameOriginRedirect(
	from: string | URL,
	location: string,
): URL | undefined {
	try {
		const base = typeof from === "string" ? new URL(from) : from;
		const next = new URL(location, base);
		if (next.origin !== base.origin) return undefined;
		return next;
	} catch {
		return undefined;
	}
}

const defaultTapHttp: TapHttp = async (url, init = {}) => {
	const explicitManual = init.redirect === "manual";
	const method = String(init.method ?? "GET").toUpperCase();
	const blockPrivate = init.blockPrivateIps === true;
	const { blockPrivateIps: _bp, ...rest } = init;
	void _bp;
	let current: string | URL = url;
	for (let hop = 0; hop <= MAX_SAME_ORIGIN_REDIRECTS; hop++) {
		const proxy = tapCnProxyUrl(current);
		const dispatcher = proxy ? agent : blockPrivate ? externalSafeAgent : agent;
		const res = proxy
			? await outgoingFetch(proxy, {
					...rest,
					redirect: "manual",
					headers: tapProxyForwardHeaders(current, rest as RequestInit),
					dispatcher,
				} as OutgoingInit)
			: await outgoingFetch(current, {
					...rest,
					redirect: "manual",
					dispatcher,
				} as OutgoingInit);
		if (explicitManual || !REDIRECT_STATUS.has(res.status)) return res;
		const location = res.headers.get("location");
		const next =
			location && (method === "GET" || method === "HEAD")
				? resolveSameOriginRedirect(current, location)
				: undefined;
		if (!next || hop === MAX_SAME_ORIGIN_REDIRECTS) {
			await res.body?.cancel().catch(() => undefined);
			throw new TapApiError(
				`TapAPI unexpected redirect ${res.status}`,
				false,
				res.status,
			);
		}
		await res.body?.cancel().catch(() => undefined);
		current = next;
	}
	throw new TapApiError("TapAPI too many redirects", false, 310);
};

let tapHttp: TapHttp = defaultTapHttp;

export function setTapHttpForTest(fn?: TapHttp) {
	tapHttp = fn ?? defaultTapHttp;
}

export class TapApiError extends Error {
	readonly timeout: boolean;
	readonly status?: number;

	constructor(message: string, timeout = false, status?: number) {
		super(message);
		this.name = "TapApiError";
		this.timeout = timeout;
		this.status = status;
	}
}

export function isTapApiError(err: unknown): err is TapApiError {
	return err instanceof Error && err.name === "TapApiError";
}

function toTapApiError(err: unknown): TapApiError {
	if (isTapApiError(err)) return err;
	const timeout = isTimeoutError(err);
	const message = err instanceof Error ? err.message : "TapAPI request failed";
	return new TapApiError(timeout ? "TapAPI timed out" : message, timeout);
}

export function isTapApiFailure(err: unknown): boolean {
	return isTapApiError(err) || isTimeoutError(err);
}

/** TapTap answered 429 Too Many Requests, after undici's own retries */
export function isTapRateLimited(err: unknown): boolean {
	for (let cur = err, i = 0; cur && i < 4; i++) {
		if (isTapApiError(cur)) return cur.status === 429;
		cur = (cur as { cause?: unknown }).cause;
	}
	return false;
}

type TapWaitStore = { notify: () => void; sent: boolean };

const tapWait = new AsyncLocalStorage<TapWaitStore>();

export function withTapWait<T>(
	notify: () => void,
	fn: () => Promise<T>,
): Promise<T> {
	return tapWait.run({ notify, sent: false }, fn);
}

/** Kernel SYN to TapTap often dies ~15s; undici's 30s connect timer never fires */
export function isRetryableTapNet(err: unknown): boolean {
	if (isTapApiError(err)) return err.timeout;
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
		if (isTimeoutError(cur)) return true;
		cur = cur.cause;
	}
	return false;
}

export function tapRemainMs(
	started: number,
	timeoutMs: number,
	now = performance.now(),
) {
	return Math.max(1_000, Math.floor(timeoutMs - (now - started)));
}

function withTimeout(
	signal: AbortSignal | null | undefined,
	timeoutMs: number,
) {
	const timeout = AbortSignal.timeout(timeoutMs);
	return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export async function tapFetch(
	url: string | URL,
	init: RequestInit & { blockPrivateIps?: boolean } = {},
	timeoutMs = TAPAPI_TIMEOUT_MS,
): Promise<Response> {
	const ctx = tapWait.getStore();
	if (ctx && !ctx.sent) {
		ctx.sent = true;
		try {
			ctx.notify();
		} catch {}
		await new Promise<void>((resolve) => setImmediate(resolve));
	}
	const method = (init.method ?? "GET").toUpperCase();
	const started = performance.now();
	let last: unknown;
	for (let attempt = 1; attempt <= TAPAPI_MAX_ATTEMPTS; attempt++) {
		const remain = tapRemainMs(started, timeoutMs);
		try {
			const res = await tapHttp(url, {
				...init,
				signal: withTimeout(init.signal, remain),
				dispatcher: agent,
			});
			const ms = Math.round(performance.now() - started);
			// undici already retried these (idempotent methods): TapTap is unavailable
			if (res.status >= 500 || res.status === 429) {
				await res.body?.cancel().catch(() => undefined);
				logger.warn(`tap ${method} ${tapUrl(url)} ${res.status} ${ms}ms`);
				throw new TapApiError(
					`TapAPI ${res.status} ${res.statusText}`,
					false,
					res.status,
				);
			}
			if (!res.ok) {
				const text = await readTextCapped(res, MAX_ERROR_BODY_BYTES);
				if (!isOauthWait(res.status, text)) {
					const code = bodyCode(text);
					logger.warn(
						`tap ${method} ${tapUrl(url)} ${res.status} ${ms}ms${code === undefined ? "" : ` code ${code}`}`,
					);
				}
				return new Response(text || null, {
					status: res.status,
					statusText: res.statusText,
					headers: res.headers,
				});
			}
			return res;
		} catch (err) {
			last = err;
			if (isTapApiError(err) && /TapAPI \d+/.test(err.message)) {
				throw err;
			}
			const elapsed = Math.round(performance.now() - started);
			const retry =
				attempt < TAPAPI_MAX_ATTEMPTS &&
				timeoutMs - elapsed > 2_000 &&
				TAP_RETRY_METHODS.has(method) &&
				isRetryableTapNet(err);
			logger.warn(
				`tap ${method} ${tapUrl(url)} fail ${elapsed}ms try ${attempt}${retry ? " retry" : ""} ${errChain(err)}`,
			);
			if (!retry) break;
		}
	}
	throw toTapApiError(last);
}

function tapUrl(url: string | URL) {
	try {
		const u = typeof url === "string" ? new URL(url) : url;
		return `${u.host}${u.pathname}`;
	} catch {
		return String(url);
	}
}

function isOauthWait(status: number, body: string) {
	if (status !== 400 && status !== 401 && status !== 428) return false;
	return /authorization_pending|authorization_waiting|slow_down/i.test(body);
}

export function bodyCode(text: string): number | undefined {
	try {
		const code = (JSON.parse(text) as { code?: unknown } | null)?.code;
		return typeof code === "number" ? code : undefined;
	} catch {
		return undefined;
	}
}
