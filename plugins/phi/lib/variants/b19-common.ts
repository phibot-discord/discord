import { fmtCount, fmtTopPercent } from "../leaderboard.ts";
import type { AccRankBadge } from "../score-avg.ts";
import { textEm } from "../text-fit.ts";

export const SPACE = {
	bond: 4,
	peer: 8,
	row: 12,
	block: 16,
	group: 24,
	part: 32,
	section: 48,
	insetChip: 8,
	insetCell: 12,
	insetCard: 24,
	insetPage: 48,
} as const;

export const HAIRLINE = 1;
export const MEASURE_SLACK = 24;

const segmenter =
	typeof Intl.Segmenter === "function"
		? new Intl.Segmenter("en", { granularity: "grapheme" })
		: null;

export function graphemes(text: string): string[] {
	return segmenter
		? Array.from(segmenter.segment(text), (s) => s.segment)
		: [...text];
}

const PICTO = /^\p{Extended_Pictographic}/u;
const PRESENTATION = /^\p{Emoji_Presentation}/u;
const MODIFIED = /^\p{Emoji_Modifier_Base}\p{Emoji_Modifier}/u;
const FLAG = /^(?:\p{Regional_Indicator}){1,2}$/u;
const KEYCAP = /^[#*0-9]\uFE0F?\u20E3$/u;

export function isEmojiImage(g: string): boolean {
	if (g.includes("\uFE0E")) return false;
	if (FLAG.test(g) || KEYCAP.test(g)) return true;
	return (
		PICTO.test(g) &&
		(g.includes("\uFE0F") ||
			g.includes("\u200D") ||
			PRESENTATION.test(g) ||
			MODIFIED.test(g))
	);
}

const EMOJI_EM = 1.15;
const INVISIBLE = /[\u200B-\u200D\u2060]|\uFE0E|\uFE0F/g;

export function graphemeEm(g: string): number {
	return isEmojiImage(g) ? EMOJI_EM : textEm(g.replace(INVISIBLE, ""));
}

export function lineEm(text: string): number {
	let em = 0;
	for (const g of graphemes(text)) em += graphemeEm(g);
	return em;
}

const CJK =
	/[\u2E80-\u2FFF\u3000-\u30FF\u3400-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/u;
const NO_LINE_START = /^[、。，．・：；！？）」』】〕〉》ー～…,.:;!?)\]}%]/u;
const OPENERS = "([{（【「『《〔〈“‘\"'";

const isWide = (g: string) => isEmojiImage(g) || CJK.test(g) || textEm(g) >= 1;

function canBreakBefore(gs: string[], i: number): boolean {
	const prev = gs[i - 1];
	const next = gs[i];
	if (prev == null || next == null) return false;
	if (NO_LINE_START.test(next) || OPENERS.includes(prev)) return false;
	return prev === " " || next === " " || isWide(prev) || isWide(next);
}

export function clipLine(text: string, widthEm: number) {
	if (lineEm(text) <= widthEm) return { text, cut: false };
	const budget = widthEm - lineEm("…");
	let out = "";
	let em = 0;
	for (const g of graphemes(text)) {
		const w = graphemeEm(g);
		if (em + w > budget) break;
		out += g;
		em += w;
	}
	return { text: `${out.trimEnd()}…`, cut: true };
}

export function wrapLines(
	raw: string,
	widthEm: number,
	maxLines: number,
): { lines: string[]; cut: boolean } {
	const gs = graphemes(raw.replace(/\s+/g, " ").trim());
	const lines: string[] = [];
	let i = 0;
	while (i < gs.length && lines.length < maxLines) {
		if (lines.length === maxLines - 1) {
			const last = clipLine(gs.slice(i).join(""), widthEm);
			lines.push(last.text);
			return { lines, cut: last.cut };
		}
		let em = 0;
		let j = i;
		let brk = -1;
		let brkEm = 0;
		while (j < gs.length && em + graphemeEm(gs[j]!) <= widthEm) {
			em += graphemeEm(gs[j]!);
			j++;
			if (j < gs.length && canBreakBefore(gs, j)) {
				brk = j;
				brkEm = em;
			}
		}
		if (j >= gs.length) {
			lines.push(gs.slice(i).join("").trimEnd());
			break;
		}
		const end = j === brk ? j : brk > i && brkEm >= widthEm / 3 ? brk : j;
		lines.push(
			gs
				.slice(i, Math.max(end, i + 1))
				.join("")
				.trimEnd(),
		);
		i = Math.max(end, i + 1);
		while (gs[i] === " ") i++;
	}
	return { lines, cut: false };
}

export type FittedTip = { lines: string[]; px: number; cut: boolean };

export function fitTip(
	raw: string,
	widthPx: number,
	sizes: number[],
	maxLines: number,
): FittedTip {
	const text = raw.replace(/\s+/g, " ").trim();
	const smallest = sizes[sizes.length - 1] ?? 16;
	if (!text) return { lines: [], px: sizes[0] ?? smallest, cut: false };
	for (const px of sizes) {
		const wrapped = wrapLines(text, widthPx / px, maxLines);
		if (!wrapped.cut) return { lines: wrapped.lines, px, cut: false };
	}
	const wrapped = wrapLines(text, widthPx / smallest, maxLines);
	return { lines: wrapped.lines, px: smallest, cut: wrapped.cut };
}

export function pickTip(tips: unknown, catalogTips: string[] | undefined) {
	if (typeof tips === "string" && tips.trim()) return tips;
	const list = (catalogTips || []).map((t) => t.trim()).filter(Boolean);
	return list.length ? list[Math.floor(Math.random() * list.length)]! : "";
}

export function pushTier(push: string): "easy" | "mid" | "hard" | "" {
	const value = Number.parseFloat(push);
	if (!Number.isFinite(value)) return "";
	return value < 99.5 ? "easy" : value < 99.85 ? "mid" : "hard";
}

const BAR_FLOOR = 10;

export function barRange(values: number[]): { lo: number; hi: number } {
	const real = values.filter((v) => v > 0);
	return real.length
		? { lo: Math.min(...real), hi: Math.max(...real) }
		: { lo: 0, hi: 0 };
}

export function barFill(value: number, lo: number, hi: number): number {
	if (!(value > 0) || !(hi > 0)) return 0;
	if (hi <= lo) return 100;
	const t = Math.min(1, Math.max(0, (value - lo) / (hi - lo)));
	return Math.round((BAR_FLOOR + (100 - BAR_FLOOR) * t) * 10) / 10;
}

export type RankParts = {
	pos: string;
	of: string;
	pct: string;
	ap: boolean;
	tag?: string;
};

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export function rankParts(raw: unknown): RankParts | null {
	if (!raw || typeof raw !== "object") return null;
	const r = raw as Partial<Record<keyof AccRankBadge, unknown>>;
	const ap = r.ap === true;
	const rank = Number(r.rank);
	const total = Number(r.total);
	const percent = r.percent == null ? Number.NaN : Number(r.percent);
	const pos = text(r.pos) || (rank > 0 ? `#${fmtCount(rank)}` : "");
	const of = text(r.of) || (total > 0 ? `/ ${fmtCount(total)}` : "");
	const pct =
		text(r.pct) ||
		(Number.isFinite(percent)
			? `${ap ? "AP" : "Top"} ${fmtTopPercent(percent)}%`
			: "");
	if (!pos || !pct) return null;
	const tag = text(r.tag);
	const parts =
		r.show === "percent"
			? { pos: "", of: "", pct, ap }
			: r.show === "place"
				? { pos, of, pct: "", ap }
				: { pos, of, pct, ap };
	return tag ? { ...parts, tag } : parts;
}

export function rankLines(row: {
	accRank?: unknown;
	accRanks?: unknown;
}): RankParts[] {
	const list = Array.isArray(row.accRanks) ? row.accRanks : [row.accRank];
	return list.flatMap((raw) => rankParts(raw) ?? []);
}
