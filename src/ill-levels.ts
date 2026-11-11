import { logger } from "./logger.ts";
import { fetchR2Object, r2Config, r2Ready } from "./r2.ts";

export type IllLevels = Map<string, string[]>;

const JACKET_LEVELS = ["EZ", "HD", "IN", "AT"] as const;

export function illLevelsKey(prefix = r2Config().prefix): string {
	return prefix ? `${prefix}/levels.json` : "levels.json";
}

export function parseIllLevels(raw: unknown): IllLevels {
	const out: IllLevels = new Map();
	if (!raw || typeof raw !== "object" || (raw as { v?: unknown }).v !== 1)
		return out;
	const songs = (raw as { songs?: unknown }).songs;
	if (!songs || typeof songs !== "object") return out;
	for (const [id, list] of Object.entries(songs)) {
		if (!Array.isArray(list)) continue;
		const levels = JACKET_LEVELS.filter((level) => list.includes(level));
		if (id.trim() && levels.length) out.set(id.trim(), levels);
	}
	return out;
}

export async function loadIllLevels(): Promise<IllLevels> {
	if (!r2Ready()) return new Map();
	try {
		const buf = await fetchR2Object(illLevelsKey(), { cache: "no-store" });
		return buf?.byteLength
			? parseIllLevels(JSON.parse(buf.toString("utf8")))
			: new Map();
	} catch (err) {
		logger.warn(`ill levels: ${err instanceof Error ? err.message : err}`);
		return new Map();
	}
}
