import { lookup as dnsLookup, type LookupOptions } from "node:dns";
import { isIP } from "node:net";
import {
	Agent,
	type Dispatcher,
	type HeadersInit,
	interceptors,
	setGlobalDispatcher,
	type RequestInit as UndiciRequestInit,
	fetch as undiciFetch,
} from "undici";

export function isPrivateIp(raw: string): boolean {
	const ip = raw
		.trim()
		.toLowerCase()
		.replace(/^\[|\]$/g, "");
	const v4 = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
	const kind = isIP(v4);
	if (kind === 4) {
		const parts = v4.split(".").map(Number);
		const [a = 0, b = 0] = parts;
		if (a === 0 || a === 10 || a === 127) return true;
		if (a === 100 && b >= 64 && b <= 127) return true;
		if (a === 169 && b === 254) return true;
		if (a === 172 && b >= 16 && b <= 31) return true;
		if (a === 192 && b === 168) return true;
		if (a === 198 && (b === 18 || b === 19)) return true;
		if (a >= 224) return true;
		return false;
	}
	if (isIP(ip) === 6) {
		if (ip === "::" || ip === "::1") return true;
		if (/^f[cd][0-9a-f]{2}:/.test(ip)) return true;
		if (/^fe[89ab][0-9a-f]:/.test(ip)) return true;
		if (/^ff[0-9a-f]{2}:/.test(ip)) return true;
		const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
		if (mappedHex) {
			const hi = parseInt(mappedHex[1]!, 16);
			const lo = parseInt(mappedHex[2]!, 16);
			return isPrivateIp(
				`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`,
			);
		}
		return false;
	}
	return true;
}

type LookupCallback = (
	err: NodeJS.ErrnoException | null,
	address: string | Array<{ address: string; family: number }>,
	family?: number,
) => void;

export function safePublicLookup(
	hostname: string,
	options: LookupOptions,
	callback: LookupCallback,
): void {
	dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
		if (err) {
			callback(err, "");
			return;
		}
		const list = Array.isArray(addresses) ? addresses : [];
		const pub = list.filter((a) => !isPrivateIp(a.address));
		if (!pub.length) {
			const blocked = new Error(
				`refused private address for ${hostname}`,
			) as NodeJS.ErrnoException;
			blocked.code = "ERR_PRIVATE_IP";
			callback(blocked, "");
			return;
		}
		if (options?.all) {
			callback(null, pub);
			return;
		}
		callback(null, pub[0]!.address, pub[0]!.family);
	});
}

export const REQUEST_TIMEOUT_MS = 30_000;

export function socketTimeouts(
	ms = REQUEST_TIMEOUT_MS,
	connect?: Record<string, unknown>,
) {
	return {
		connectTimeout: ms,
		connect: { timeout: ms, ...connect },
	};
}

/** Undici ALPN-h2 against TapTap closes the stream with NGHTTP2_PROTOCOL_ERROR */
export const outgoingAgentDefaults = { allowH2: false as const };

/** Longest Retry-After the retry interceptor waits; past that the caller sees the 429/5xx */
export const RETRY_AFTER_CAP_MS = 2_000;

/** `"status"`: only 429/5xx here, tapFetch retries the rest; `false`: cfFetch does every retry */
export function outgoingAgent(
	opts?: ConstructorParameters<typeof Agent>[0],
	{
		retry = true,
		blockPrivateIps = false,
	}: { retry?: boolean | "status"; blockPrivateIps?: boolean } = {},
): Dispatcher {
	const connect = blockPrivateIps
		? {
				...(typeof opts?.connect === "object" && opts.connect
					? opts.connect
					: {}),
				lookup: safePublicLookup as never,
			}
		: opts?.connect;
	const agent = new Agent({
		...outgoingAgentDefaults,
		...opts,
		...(connect ? { connect } : {}),
	});
	if (!retry) return agent;
	return agent.compose(
		interceptors.retry({
			maxRetries: 2,
			minTimeout: 100,
			maxTimeout: RETRY_AFTER_CAP_MS,
			methods: ["GET", "HEAD", "OPTIONS", "PUT", "DELETE"],
			...(retry === "status" ? { errorCodes: [], throwOnError: false } : {}),
		}),
	);
}

const defaultAgent = outgoingAgent({
	connections: 16,
	pipelining: 1,
	keepAliveTimeout: 10_000,
	keepAliveMaxTimeout: 30_000,
	headersTimeout: REQUEST_TIMEOUT_MS,
	bodyTimeout: REQUEST_TIMEOUT_MS,
	...socketTimeouts(),
});

setGlobalDispatcher(defaultAgent);

export type OutgoingInit = {
	method?: string;
	headers?: HeadersInit;
	body?: RequestInit["body"] | Buffer | Uint8Array | string;
	signal?: AbortSignal | null;
	dispatcher?: Dispatcher;
	redirect?: "follow" | "manual";
};

/** undici's fetch: Next's drops `dispatcher`, `request()` is RST by TapTap, Node `FormData` is stringified */
export async function outgoingFetch(
	url: string | URL,
	init: OutgoingInit = {},
): Promise<Response> {
	const res = await undiciFetch(String(url), {
		method: init.method,
		headers: init.headers,
		body: init.body as UndiciRequestInit["body"],
		signal: init.signal ?? undefined,
		dispatcher: init.dispatcher ?? defaultAgent,
		redirect: init.redirect ?? "follow",
	});
	return res as unknown as Response;
}

export function isTimeoutError(err: unknown): boolean {
	let cur: unknown = err;
	for (let i = 0; i < 4 && cur; i++) {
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
		const code = (cur as { code?: string }).code;
		if (typeof code === "string" && /TIMEOUT/i.test(code)) return true;
		if (/timeout|timed out|aborted/i.test(cur.message)) return true;
		cur = cur.cause;
	}
	return false;
}

export function errCode(err: unknown): string | undefined {
	return err && typeof err === "object" && "code" in err
		? String((err as { code?: unknown }).code || "")
		: undefined;
}

export function errChain(err: unknown): string {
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
