import { existsSync as fsExists } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import {
	type CacheFiles,
	claimCacheRoot,
	KEEP_RECENT_MS,
	markFileUsed,
	pruneToBudget,
	retryAfterPrune,
} from "../plugins/phi/lib/disk-budget.ts";
import { logger } from "./logger.ts";
import { illDir } from "./paths.ts";
import { poolAll } from "./pool.ts";
import { fetchR2Object, r2Config } from "./r2.ts";

const DEFAULT_CACHE_ROOT = "/tmp/phi-web-ill";
const CACHE_ROOT = process.env.PHI_ILL_CACHE?.trim() || DEFAULT_CACHE_ROOT;
const DEFAULT_ILL_CACHE_MB = 128;
const ILL_PRUNE_GAP_MS = 30_000;
const ILL_EMERGENCY_PRUNE_GAP_MS = 2_000;
let prunedAt = 0;
let emergencyPrunedAt = 0;

export function illCacheBytes(raw: string | undefined): number {
	const mb = Number(raw?.trim());
	return (
		(Number.isFinite(mb) && mb > 0 ? mb : DEFAULT_ILL_CACHE_MB) * 1024 * 1024
	);
}

const ILL_CACHE_BYTES = illCacheBytes(process.env.PHI_ILL_CACHE_MB);

const JACKET_FILES: CacheFiles = {
	setting: "PHI_ILL_CACHE",
	folders: [
		r2Config().prefix,
		`${r2Config().htmlPrefix}/avatar`,
		`${r2Config().htmlPrefix}/otherimg`,
	],
	nested: true,
	name: /\.png$/,
	marker: ".phi-jacket-cache",
};
let rootClaimed = false;

export function pruneIllCache(
	maxBytes = ILL_CACHE_BYTES,
	now = Date.now(),
	force = false,
): number | undefined | null {
	if (!force) {
		if (now - prunedAt < ILL_PRUNE_GAP_MS) return null;
		prunedAt = now;
		return pruneToBudget(
			CACHE_ROOT,
			maxBytes,
			JACKET_FILES,
			now,
			KEEP_RECENT_MS,
		);
	}
	if (now - emergencyPrunedAt < ILL_EMERGENCY_PRUNE_GAP_MS) return null;
	emergencyPrunedAt = now;
	prunedAt = now;
	return pruneToBudget(CACHE_ROOT, maxBytes, JACKET_FILES, now, 0);
}

function pruneNote(left: number | undefined | null): string {
	if (left === null) return "the last prune ran less than 30 s ago";
	if (left === undefined) return "its folder is never pruned";
	return `pruned to ${Math.round(left / 1048576)} MB`;
}

const ILL_FETCH_CONCURRENCY = 48;

function pngName(id: string): string {
	return id.replace(/\.0$/, ".png");
}

function safePathSegment(segment: string): boolean {
	if (
		!segment ||
		segment === "." ||
		segment === ".." ||
		segment.includes("/") ||
		segment.includes("\\") ||
		segment.includes("\0")
	) {
		return false;
	}
	for (let i = 0; i < segment.length; i++) {
		const code = segment.charCodeAt(i);
		if (code < 0x20 || code === 0x7f) return false;
	}
	return true;
}

function insideRoot(root: string, candidate: string): boolean {
	const base = resolve(root);
	const target = resolve(candidate);
	return target.startsWith(base.endsWith(sep) ? base : `${base}${sep}`);
}

export function songIllPath(
	originalIll: string,
	id: string,
	kind: "common" | "blur" | "low" = "common",
	sp = false,
	level?: string,
): string {
	if (!safePathSegment(id)) return "";
	if (level !== undefined && !safePathSegment(level)) return "";
	const png = pngName(id);
	if (!safePathSegment(png)) return "";
	const dir = kind === "blur" ? "illBlur" : kind === "low" ? "illLow" : "ill";
	const out = sp
		? join(originalIll, "SP", png)
		: level
			? join(originalIll, dir, level, png)
			: join(originalIll, dir, png);
	return insideRoot(originalIll, out) ? out : "";
}

export function chapIllPath(originalIll: string, name: string): string {
	if (!safePathSegment(name)) return "";
	const out = join(originalIll, "chap", `${name}.png`);
	return insideRoot(originalIll, out) ? out : "";
}

function underIllTree(absPath: string): string | undefined {
	const ill = illDir().replace(/\\/g, "/");
	const n = absPath.replace(/\\/g, "/");
	if (n === ill || n.startsWith(`${ill}/`))
		return n.slice(ill.length).replace(/^\//, "");
	const marker = "/original_ill/";
	const i = n.indexOf(marker);
	if (i >= 0) return n.slice(i + marker.length);
	return undefined;
}

const HTML_IMAGE_RE = /\/html\/((?:avatar|otherimg)\/[^/]+)$/;

function decodeEntities(s: string): string {
	return s.replace(
		/&(amp|#38|#x26|#39|#x27|quot|#34|lt|gt);/gi,
		(_m, e: string) =>
			(
				({
					amp: "&",
					"#38": "&",
					"#x26": "&",
					"#39": "'",
					"#x27": "'",
					quot: '"',
					"#34": '"',
					lt: "<",
					gt: ">",
				}) as Record<string, string>
			)[e.toLowerCase()] ?? _m,
	);
}

function safeRelKey(key: string): string | undefined {
	if (!key || key.includes("\0") || key.startsWith("/")) return undefined;
	const parts = key.split("/");
	if (parts.some((p) => !p || p === "." || p === "..")) return undefined;
	return key;
}

export function assetKeyOf(rawPath: string): string | undefined {
	const absPath = decodeEntities(rawPath);
	const ill = underIllTree(absPath);
	if (ill) {
		const prefix = r2Config().prefix;
		return safeRelKey(prefix ? `${prefix}/${ill}` : ill);
	}
	const html = HTML_IMAGE_RE.exec(absPath.replace(/\\/g, "/"))?.[1];
	if (html) return safeRelKey(`${r2Config().htmlPrefix}/${html}`);
	return undefined;
}

export function fallbackKeyOf(key: string): string | undefined {
	const { prefix, htmlPrefix } = r2Config();
	const illBase = prefix ? `${prefix}/ill/` : "ill/";
	if (key.startsWith(illBase)) {
		return `${prefix ? `${prefix}/` : ""}illLow/${key.slice(illBase.length)}`;
	}
	const avatarBase = `${htmlPrefix}/avatar/`;
	const defaultAvatar = `${avatarBase}Introduction.png`;
	if (key.startsWith(avatarBase) && key !== defaultAvatar) return defaultAvatar;
	return undefined;
}

async function fetchBytes(key: string): Promise<Buffer | undefined> {
	const buf = await fetchR2Object(key, { cache: "no-store" });
	if (buf?.byteLength) return buf;
	return undefined;
}

function diskPath(key: string) {
	return join(/*turbopackIgnore: true*/ CACHE_ROOT, key);
}

type Located = { dest: string; fetched: boolean };
const locating = new Map<string, Promise<Located | undefined>>();

async function writeOnce(dest: string, buf: Buffer) {
	await mkdir(/*turbopackIgnore: true*/ dirname(dest), { recursive: true });
	const tmp = `${dest}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
	try {
		await writeFile(/*turbopackIgnore: true*/ tmp, buf);
		await rename(/*turbopackIgnore: true*/ tmp, dest);
	} catch (err) {
		await rm(/*turbopackIgnore: true*/ tmp, { force: true });
		throw err;
	}
}

/** Write via a temp name + rename so a concurrent reader never sees a partial file */
async function writeAtomic(dest: string, buf: Buffer) {
	if (!rootClaimed) {
		rootClaimed = true;
		claimCacheRoot(CACHE_ROOT, JACKET_FILES, CACHE_ROOT === DEFAULT_CACHE_ROOT);
	}
	await retryAfterPrune(
		() => writeOnce(dest, buf),
		(err) => {
			const left = pruneIllCache(ILL_CACHE_BYTES / 2, Date.now(), true);
			logger.warn(
				`jacket cache write failed (${err instanceof Error ? err.message : err}), ${pruneNote(left)}`,
			);
		},
	);
}

/** Path of the cached file for R2 `key`, downloading it once (then its fallback) */
function locateAsset(key: string): Promise<Located | undefined> {
	const pending = locating.get(key);
	if (pending) return pending;
	const job = (async () => {
		const candidates = [key, fallbackKeyOf(key)].filter((k): k is string =>
			Boolean(k),
		);
		for (const candidate of candidates) {
			const dest = diskPath(candidate);
			if (fsExists(/*turbopackIgnore: true*/ dest)) {
				markFileUsed(dest);
				return { dest, fetched: false };
			}
			const buf = await fetchBytes(candidate);
			if (!buf) continue;
			await writeAtomic(dest, buf);
			markFileUsed(dest);
			return { dest, fetched: true };
		}
		logger.warn(`asset r2 miss ${key}`);
		return undefined;
	})().finally(() => locating.delete(key));
	locating.set(key, job);
	return job;
}

/** One pass over the HTML for all path rewrites (instead of one split/join per jacket) */
export function applyIllPaths(html: string, map: Map<string, string>): string {
	const froms = [...map.keys()].filter((from) => from !== map.get(from));
	if (!froms.length) return html;
	const re = new RegExp(
		froms
			.sort((a, b) => b.length - a.length)
			.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
			.join("|"),
		"g",
	);
	return html.replace(re, (hit) => map.get(hit) ?? hit);
}

/** Start downloading images before they are needed (runs while other card data is fetched) */
export function prefetchIlls(paths: Array<string | undefined>): void {
	const wanted = paths.filter((p): p is string => Boolean(p));
	if (!wanted.length) return;
	void hydrateIlls(wanted).catch(() => undefined);
}

/** Template image path → local disk path, pulling jackets / avatars / icons from R2 on first use */
export async function hydrateIlls(
	paths: string[],
	concurrency = ILL_FETCH_CONCURRENCY,
): Promise<Map<string, string>> {
	const mapped = new Map<string, string>();
	const wanted: Array<[path: string, key: string]> = [];
	for (const p of new Set(paths)) {
		const key = p ? assetKeyOf(p) : undefined;
		if (!key) continue;
		// A local copy (git clone of the jackets, bundled icons) wins; R2 only fills what is missing
		const local = decodeEntities(p);
		if (fsExists(local)) {
			if (local !== p) mapped.set(p, local);
			continue;
		}
		wanted.push([p, key]);
	}
	if (!wanted.length) return mapped;
	const started = performance.now();
	let hits = 0;
	let fetched = 0;
	await poolAll(wanted, concurrency, async ([path, key]) => {
		const hit = await locateAsset(key);
		if (!hit) return;
		mapped.set(path, hit.dest);
		hits += 1;
		if (hit.fetched) fetched += 1;
	});
	if (fetched) pruneIllCache();
	if (fetched) {
		logger.ok(
			`assets ${hits}/${wanted.length} (${fetched} fetched) in ${Math.round(performance.now() - started)}ms → ${CACHE_ROOT}`,
		);
	} else if (!hits) logger.warn(`assets miss ${wanted.length}`);
	return mapped;
}
