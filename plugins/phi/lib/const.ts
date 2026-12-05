export const ALL_LEVEL = ["EZ", "HD", "IN", "AT", "LEGACY"] as const;
export const LEVEL = ["EZ", "HD", "IN", "AT"] as const;
export type LevelKind = (typeof LEVEL)[number];

export const LEVEL_NUM: Record<string, number> = {
	EZ: 0,
	HD: 1,
	IN: 2,
	AT: 3,
	LEGACY: 4,
};

export const PHI_KV = "phi";

export function kvKey(...parts: Array<string | number>) {
	return `${PHI_KV}:${parts.map(String).join(":")}`;
}

export const PHI_SYNC_ORIGIN = "https://sync.phibot.dev";

export const PHI_CHART_TAG_API = (
	process.env.PHI_CHART_TAG_API || PHI_SYNC_ORIGIN
).replace(/\/+$/, "");

export const PHI_PROXY_KEY = process.env.PHI_PROXY_KEY?.trim() || "";
export const PROXY_KEY_HEADER = "x-phi-proxy-key";

const UPSTREAM_DIRECT_HOST =
	/(^|\.)(phib19\.top|tapapis\.cn|tapfiles\.cn|tapapis\.com)$/i;

function configuredProxyHosts(): Set<string> {
	const hosts = new Set<string>();
	for (const raw of [
		PHI_SYNC_ORIGIN,
		PHI_CHART_TAG_API,
		process.env.TAP_PROXY_URL,
	]) {
		const trimmed = raw?.trim();
		if (!trimmed || trimmed === "off") continue;
		try {
			const h = new URL(trimmed).hostname.toLowerCase();
			if (h && !UPSTREAM_DIRECT_HOST.test(h)) hosts.add(h);
		} catch {}
	}
	return hosts;
}

export function isProxyHost(url: string | URL): boolean {
	try {
		const parsed = typeof url === "string" ? new URL(url) : url;
		if (parsed.protocol !== "https:" && parsed.protocol !== "http:")
			return false;
		const host = parsed.hostname.toLowerCase();
		if (UPSTREAM_DIRECT_HOST.test(host)) return false;
		if (configuredProxyHosts().has(host)) return true;
		return /\.workers\.dev$/i.test(host);
	} catch {
		return false;
	}
}
