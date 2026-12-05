function origin(): string {
	return (process.env.PHI_CLOUD_SYNC_URL ?? "").trim().replace(/\/+$/, "");
}

export function isCloudSyncToken(token: unknown): token is string {
	return typeof token === "string" && /^CS[a-z0-9]{23}$/.test(token);
}

export function cloudSyncBase(session: string | undefined): string | undefined {
	const at = origin();
	return at && isCloudSyncToken(session) ? `${at}/1.1` : undefined;
}

export function cloudSyncUrl(url: string): string {
	const at = origin();
	const query = url.indexOf("?");
	if (!at || query < 0 || !url.startsWith(`${at}/1.1/`)) return url;
	return `${url.slice(0, query)}?q64=${Buffer.from(url.slice(query + 1)).toString("base64url")}`;
}

export function cloudSyncHost(): string | undefined {
	try {
		return new URL(origin()).hostname.toLowerCase();
	} catch {
		return undefined;
	}
}

export function cloudSyncReady(): boolean {
	return Boolean(origin() && cloudSyncKey());
}

export function cloudSyncFetch(
	path: string,
	init: { method?: string; body?: unknown; timeoutMs?: number } = {},
): Promise<Response> {
	const json = init.body !== undefined;
	return fetch(`${origin()}${path}`, {
		method: init.method ?? "GET",
		headers: {
			Authorization: `Bearer ${cloudSyncKey()}`,
			...(json ? { "Content-Type": "application/json" } : {}),
		},
		body: json ? JSON.stringify(init.body) : undefined,
		redirect: "manual",
		signal: AbortSignal.timeout(init.timeoutMs ?? 15_000),
	});
}

export function cloudSyncCaUrl(): string {
	return `${origin()}/relay/ca.crt`;
}

export type SaveSource = "phibot" | "taptap";

export function saveSourceOf(
	token: string | undefined,
): SaveSource | undefined {
	if (!token) return undefined;
	return isCloudSyncToken(token) ? "phibot" : "taptap";
}

export function cloudSyncKey(): string {
	return (process.env.PHI_CLOUD_SYNC_KEY ?? "").trim();
}
