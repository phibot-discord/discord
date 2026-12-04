import { textEm } from "../text-fit.ts";
import type { RankParts } from "./b19-common.ts";

export const LEVELS = new Set(["EZ", "HD", "IN", "AT", "LEGACY"]);
export const GRADES = new Set([
	"phi",
	"FC",
	"V",
	"S",
	"A",
	"B",
	"C",
	"F",
	"NEW",
]);

export function levelClass(rank: string): string {
	return LEVELS.has(rank) ? rank.toLowerCase() : "unknown";
}

export function optNum(v: unknown): number | undefined {
	if (v == null || v === "") return undefined;
	const n = typeof v === "number" ? v : Number(v);
	return Number.isFinite(n) ? n : undefined;
}

export function num(v: unknown, fallback = 0): number {
	return optNum(v) ?? fallback;
}

export function str(v: unknown): string {
	return typeof v === "string" ? v : v == null ? "" : String(v);
}

export function rec(v: unknown): Record<string, unknown> {
	return v && typeof v === "object" && !Array.isArray(v)
		? (v as Record<string, unknown>)
		: {};
}

export function list(v: unknown): unknown[] {
	return Array.isArray(v) ? v : [];
}

export function fmtFixed(v: unknown, dp: number, fallback = "—"): string {
	const n = optNum(v);
	return n == null ? fallback : n.toFixed(dp);
}

export function paddedScore(score: unknown): { lead: string; rest: string } {
	const n = Math.min(1_000_000, Math.max(0, Math.round(num(score))));
	const rest = String(n);
	return { lead: "0".repeat(7 - rest.length), rest };
}

export function fmtScore7(score: number): string {
	return String(Math.max(0, Math.round(score))).padStart(7, "0");
}

export function decodeHtmlEntities(raw: string): string {
	return raw
		.replace(/&nbsp;/gi, " ")
		.replace(/&lt;/gi, "<")
		.replace(/&gt;/gi, ">")
		.replace(/&quot;/gi, '"')
		.replace(/&#39;|&apos;/gi, "'")
		.replace(/&#(\d+);/g, (m, d: string) => {
			const cp = Number(d);
			return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
		})
		.replace(/&#x([0-9a-f]+);/gi, (m, h: string) => {
			const cp = parseInt(h, 16);
			return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
		})
		.replace(/&amp;/gi, "&");
}

export function richPlain(html: string): string {
	return decodeHtmlEntities(
		html.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, ""),
	).replace(/\r/g, "");
}

export function richTextLines(html: string): string[] {
	return richPlain(html)
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean);
}

export function truncateEm(text: string, maxEm: number): string {
	if (textEm(text) <= maxEm) return text;
	const budget = maxEm - textEm("…");
	let out = "";
	let em = 0;
	for (const ch of text) {
		const w = textEm(ch);
		if (em + w > budget) break;
		out += ch;
		em += w;
	}
	return `${out.trimEnd()}…`;
}

export function ellipsizePx(text: string, widthPx: number, px: number): string {
	if (textEm(text) * px <= widthPx) return text;
	return truncateEm(text, widthPx / px);
}

export type FittedRank = RankParts & { px: number; showOf: boolean };

export function fitRankLine(
	parts: RankParts,
	widthPx: number,
	sizes: readonly number[],
	gaps: { tag: number; of: number; pct: number },
	posMul: number,
): FittedRank {
	const lineW = (px: number, withOf: boolean) =>
		(parts.tag ? textEm(parts.tag) * px + gaps.tag : 0) +
		textEm(parts.pos) * px * posMul +
		(withOf ? gaps.of + textEm(parts.of) * px : 0) +
		(parts.pct ? (parts.pos ? gaps.pct : 0) + textEm(parts.pct) * px : 0);
	const showOf = Boolean(parts.of);
	for (const px of sizes) {
		if (lineW(px, showOf) <= widthPx) return { ...parts, px, showOf };
	}
	return { ...parts, px: sizes[sizes.length - 1]!, showOf: false };
}

export type LinePt = { x: number; y: number };

export function extractLinePoints(segs: unknown): LinePt[] {
	const pts: LinePt[] = [];
	if (!Array.isArray(segs)) return pts;
	for (const seg of segs) {
		if (!Array.isArray(seg) || seg.length < 4) continue;
		const x1 = Number(seg[0]);
		const y1 = Number(seg[1]);
		const x2 = Number(seg[2]);
		const y2 = Number(seg[3]);
		if (
			!Number.isFinite(x1) ||
			!Number.isFinite(y1) ||
			!Number.isFinite(x2) ||
			!Number.isFinite(y2)
		)
			continue;
		const last = pts[pts.length - 1];
		if (!last || Math.abs(last.x - x1) > 1e-6 || Math.abs(last.y - y1) > 1e-6)
			pts.push({ x: x1, y: y1 });
		pts.push({ x: x2, y: y2 });
	}
	return pts;
}

export type RawBoxGroup<T = unknown> = {
	date: string;
	total: number;
	tiles: T[];
};

export function regroupBoxes<T = unknown>(boxLine: unknown): RawBoxGroup<T>[] {
	const groups: RawBoxGroup<T>[] = [];
	for (const row of list(boxLine)) {
		for (const rawBox of list(row)) {
			if (!rawBox || typeof rawBox !== "object") continue;
			const box = rawBox as Record<string, unknown>;
			let group = groups[groups.length - 1];
			if (typeof box.date === "string" || !group) {
				group = { date: str(box.date), total: 0, tiles: [] };
				groups.push(group);
			}
			for (const tile of list(box.song)) if (tile) group.tiles.push(tile as T);
			const n = optNum(box.update_num);
			if (n != null && n > 0) group.total = n;
		}
	}
	for (const g of groups) g.total = Math.max(g.total, g.tiles.length);
	return groups;
}

export function snapChartMap(
	snap: unknown,
): Map<string, { id: string; rank: string }> {
	const out = new Map<string, { id: string; rank: string }>();
	const s = rec(snap);
	for (const raw of [...list(s.phi), ...list(s.b27)]) {
		const c = rec(raw);
		const id = str(c.id);
		if (id) out.set(`${id}|${str(c.rank)}`, { id, rank: str(c.rank) });
	}
	return out;
}
