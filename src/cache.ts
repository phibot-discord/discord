import { createHash } from "node:crypto";
import { kvKey } from "../plugins/phi/lib/const.ts";
import { evictOldest, evictToBudget } from "../plugins/phi/lib/lru.ts";
import { runInBackground } from "./background.ts";
import { parseCachedHeight } from "./card-image-cache.ts";
import type { KvStore } from "./kv.ts";
import { logger } from "./logger.ts";
import { poolAll } from "./pool.ts";
import {
	deleteR2Object,
	listR2Keys,
	putR2Object,
	r2CacheConfig,
	r2WriteReady,
	readPrivateR2Object,
} from "./r2.ts";
import { formatExt, formatMime, type RenderFormat } from "./sdk/index.ts";

const CARD_TTL_MS = 6 * 60 * 60 * 1000;
/** In the private cache bucket (r2CacheConfig), which expires everything 7 days after it is written */
const CARD_R2_PREFIX = "cards";

const pngBufferCache = new Map<string, Buffer>();
const PNG_BUFFER_CACHE_BYTES = 64 * 1024 * 1024;
let pngBufferBytes = 0;
const heightMem = new Map<string, number>();
const HEIGHT_MEM_MAX = 200;

function rememberPng(key: string, bytes: Buffer) {
	const prev = pngBufferCache.get(key);
	if (prev) pngBufferBytes -= prev.byteLength;
	pngBufferCache.delete(key);
	pngBufferCache.set(key, bytes);
	pngBufferBytes += bytes.byteLength;
	pngBufferBytes = evictToBudget(
		pngBufferCache,
		pngBufferBytes,
		PNG_BUFFER_CACHE_BYTES,
		(value) => value.byteLength,
	);
}

function rememberHeightMem(id: string, height: number) {
	heightMem.delete(id);
	heightMem.set(id, height);
	evictOldest(heightMem, HEIGHT_MEM_MAX);
}

function heightCacheKey(id: string) {
	return kvKey("cardHeight", id);
}

export async function readCachedHeight(
	store: PngStore["store"],
	id: string,
): Promise<number | undefined> {
	const hot = heightMem.get(id);
	if (hot) return hot;
	try {
		const n = parseCachedHeight(await store.get(heightCacheKey(id)));
		if (n) rememberHeightMem(id, n);
		return n;
	} catch (err) {
		logger.warn(
			`height cache read skipped: ${err instanceof Error ? err.message : err}`,
		);
		return undefined;
	}
}

async function persistHeight(
	store: PngStore["store"],
	id: string,
	height: number,
) {
	try {
		await store.set(heightCacheKey(id), String(height), {
			ttlMs: CARD_TTL_MS,
			background: true,
		});
	} catch (err) {
		logger.warn(
			`height cache write skipped: ${err instanceof Error ? err.message : err}`,
		);
	}
}

export async function writeCachedHeight(
	store: PngStore["store"],
	id: string,
	height: number,
): Promise<void> {
	const n = parseCachedHeight(height);
	if (!n) return;
	rememberHeightMem(id, n);
	runInBackground(persistHeight(store, id, n));
}

export function cardEtag(parts: string[]): string {
	return createHash("sha256")
		.update(parts.join("|"))
		.digest("hex")
		.slice(0, 24);
}

export function cacheKey(kind: string, userId: string, etag: string): string {
	return kvKey("webCard", "png", kind, userId, etag);
}

type PngStore = { store: KvStore };

/** One card as R2 files it: `version` changes when the card goes stale (new save, cache bypass, renderer), `variant`
 * covers everything a user can pick (style, locale, options) and the encoding */
export type CardSlot = {
	userId: string;
	kind: string;
	version: string;
	variant: string;
	format: RenderFormat;
};

function digest(text: string, hex: number): string {
	return createHash("sha256").update(text).digest("hex").slice(0, hex);
}

function userCardDir(userId: string): string {
	return `${CARD_R2_PREFIX}/${userId.replace(/[^\w-]/g, "_")}/`;
}

/** `cards/<user>/<kind>/<version>-<variant>.<ext>`: a user's cards share a folder, a kind's current files a prefix */
export function cardR2Keys(slot: CardSlot) {
	const dir = `${userCardDir(slot.userId)}${slot.kind}/`;
	const version = digest(slot.version, 16);
	return {
		dir,
		current: `${dir}${version}-`,
		key: `${dir}${version}-${digest(slot.variant, 32)}.${formatExt(slot.format)}`,
	};
}

function cacheReady(): boolean {
	return r2WriteReady(r2CacheConfig());
}

export function cardDownloadFilename(kind: string, ext = "jpg"): string {
	return `${kind.replace(/[^\w.-]+/g, "_")}.${ext}`;
}

export function cardFilenameFromCacheKey(key: string, ext = "jpg"): string {
	return cardDownloadFilename(key.split(":")[3] || "card", ext);
}

export type CachedCard = { bytes: Buffer; store: "mem" | "r2" | "kv" };

export function durableCardStore(store: CachedCard["store"]): "r2" | "kv" {
	if (store === "kv") return "kv";
	if (store === "r2") return "r2";
	return cacheReady() ? "r2" : "kv";
}

/** `slot` places the card in R2; without one, only memory (or KV, when R2 is not set up) holds it */
export type CardCacheOpts = { durable?: boolean; slot?: CardSlot };

export async function readCachedPng(
	host: PngStore,
	key: string,
	opts: CardCacheOpts = {},
): Promise<CachedCard | undefined> {
	const hot = pngBufferCache.get(key);
	if (hot) {
		rememberPng(key, hot);
		return { bytes: hot, store: "mem" };
	}
	if (opts.durable === false) return undefined;
	if (cacheReady()) {
		if (!opts.slot) return undefined;
		const buf = await readPrivateR2Object(
			cardR2Keys(opts.slot).key,
			r2CacheConfig(),
		);
		if (buf?.byteLength) {
			rememberPng(key, buf);
			return { bytes: buf, store: "r2" };
		}
		return undefined;
	}
	const raw = await host.store.get(key);
	if (!raw) return undefined;
	const bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(raw, "base64");
	rememberPng(key, bytes);
	return { bytes, store: "kv" };
}

const cleanedDirs = new Map<string, string>();
const CLEANED_MAX = 4_000;

/** Every file in the kind's folder that is not of the current version: the new card replaces them */
async function dropStaleCards(dir: string, current: string) {
	if (cleanedDirs.get(dir) === current) return;
	const cfg = r2CacheConfig();
	const stale = (await listR2Keys(dir, cfg)).filter(
		(k) => !k.startsWith(current),
	);
	await poolAll(stale, 8, (k) => deleteR2Object(k, cfg));
	cleanedDirs.delete(dir);
	cleanedDirs.set(dir, current);
	evictOldest(cleanedDirs, CLEANED_MAX);
	if (stale.length) logger.info(`card cache: ${stale.length} stale removed`);
}

type CardFile = { key: string; bytes: Buffer; slot?: CardSlot };

async function persistCards(
	host: PngStore,
	main: CardFile,
	others: CardFile[],
) {
	try {
		if (cacheReady()) {
			const placed = [main, ...others].flatMap((f) =>
				f.slot ? [{ ...f, slot: f.slot, at: cardR2Keys(f.slot) }] : [],
			);
			const first = placed[0];
			if (!first) return;
			await Promise.all(
				placed.map((f) =>
					putR2Object(f.at.key, f.bytes, formatMime(f.slot.format), {
						contentDisposition: `attachment; filename="${cardFilenameFromCacheKey(f.key, formatExt(f.slot.format))}"`,
						cache: "no-store",
						background: true,
						cfg: r2CacheConfig(),
					}),
				),
			);
			await dropStaleCards(first.at.dir, first.at.current);
			return;
		}
		await host.store.set(main.key, main.bytes.toString("base64"), {
			ttlMs: CARD_TTL_MS,
			background: true,
		});
	} catch (err) {
		logger.warn(
			`card cache write skipped: ${err instanceof Error ? err.message : err}`,
		);
	}
}

export async function writeCachedPng(
	host: PngStore,
	key: string,
	bytes: Buffer,
	opts: CardCacheOpts & { display?: CardFile } = {},
): Promise<void> {
	rememberPng(key, bytes);
	if (opts.durable === false) return;
	runInBackground(
		persistCards(
			host,
			{ key, bytes, slot: opts.slot },
			opts.display ? [opts.display] : [],
		),
	);
}

export function resetCardCacheForTest() {
	pngBufferCache.clear();
	pngBufferBytes = 0;
	heightMem.clear();
	cleanedDirs.clear();
}

/** After a cache bypass every card the user has is stale: drop the whole folder */
export async function dropUserCards(userId: string): Promise<void> {
	pngBufferCache.forEach((bytes, k) => {
		if (k.split(":")[4] !== userId) return;
		pngBufferCache.delete(k);
		pngBufferBytes -= bytes.byteLength;
	});
	const dir = userCardDir(userId);
	for (const k of cleanedDirs.keys()) {
		if (k.startsWith(dir)) cleanedDirs.delete(k);
	}
	if (!cacheReady()) return;
	const cfg = r2CacheConfig();
	try {
		const keys = await listR2Keys(dir, cfg);
		await poolAll(keys, 8, (k) => deleteR2Object(k, cfg));
	} catch (err) {
		logger.warn(
			`card cache drop skipped: ${err instanceof Error ? err.message : err}`,
		);
	}
}
