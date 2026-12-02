export function isCloudSyncToken(token: unknown): token is string {
	return typeof token === "string" && /^CS[a-z0-9]{23}$/.test(token);
}
