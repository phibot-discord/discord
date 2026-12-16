import type { CardKind } from "../../../../src/card-kinds.ts";
import { cardCopy, type PhiLocale } from "../card-i18n.ts";
import { fCompute } from "../fcompute.ts";
import { escapeHtml } from "../html.ts";
import { fitEm, textEm } from "../text-fit.ts";
import {
	barFill,
	barRange,
	type FittedTip,
	fitTip,
	HAIRLINE,
	MEASURE_SLACK,
	pickTip,
	pushTier,
	type RankParts,
	rankLines,
	SPACE,
} from "./b19-common.ts";
import {
	decodeHtmlEntities as decodeEntities,
	type FittedRank,
	fitRankLine,
	fmtFixed as fixed,
	richTextLines as nameLines,
	optNum as num,
	LEVELS as RANKS,
	GRADES as RATINGS,
	truncateEm,
} from "./shared.ts";
import type { CardData, CardVariant, VariantContext } from "./types.ts";

export { nameLines, truncateEm };

const CARD_W = 640;
const PANEL_W = CARD_W - 2 * SPACE.insetCard;
const AVATAR_W = 64;
const BADGE_BAND_H = 36;

export const GEOMETRY = {
	cardW: CARD_W,
	nameW: PANEL_W - AVATAR_W - SPACE.block,
	infoW: PANEL_W - 52 - SPACE.row - 176 - SPACE.block,
	peerMarkW: 8 + SPACE.bond,
	plotW: 540,
	plotH: 184,
	xLabelW: 60,
	panelW: PANEL_W,
	tagNameW: 172,
	chipTextW: 114,
	kickerW: PANEL_W,
	kickerGap: SPACE.peer,
	chipPadW: 2 * SPACE.insetChip + 2 * HAIRLINE,
	rankTagGapW: SPACE.bond,
	rankGapW: SPACE.bond,
	rankPctGapW: SPACE.peer,
	tipW: 392,
} as const;

const TITLE_MAX_PX = 25;
const TITLE_MIN_PX = 22;
const TITLE_TWO_MIN_PX = 19;
const TITLE_LH = 1.2;
const NAME_MAX_PX = 32;
const NAME_MIN_PX = 24;
const NAME_WRAP_MAX_PX = 28;
const NAME_WRAP_MIN_PX = 20;
const NAME_LH = 1.2;
const SMALL_MAX_PX = 17;
const SMALL_MIN_PX = 15;
const CHIP_MAX_PX = 17;
const CHIP_MIN_PX = 14;
const KICKER_PX = 16;
const KICKER_MIN_PX = 13;
const RANK_NUM_PX = { wide: 40, long: 28 };
const SLACK = 0.95;
const BOLD_SLACK = 0.88;

const SEC_LINE = 18 + SPACE.row + HAIRLINE;

export const HEIGHTS = {
	headTop: BADGE_BAND_H + SPACE.row,
	mast: 24,
	chipsTop: SPACE.row,
	chipLineGap: SPACE.peer,
	chipPad: 2 * SPACE.bond + 2 * HAIRLINE,
	rksTop: SPACE.row,
	rks: 112,
	byTop: SPACE.block,
	avatar: AVATAR_W,
	meta: SPACE.bond + 34,
	stats: SPACE.block + 34 + 3 * 40,
	listTop: SPACE.section,
	legend: 20,
	section: SPACE.part + SEC_LINE,
	sectionFirst: SEC_LINE,
	none: 140,
	analysisTop: SPACE.section,
	analysisHead: SEC_LINE,
	summary: SPACE.row + 60,
	histogram: SPACE.block + 184 + SPACE.bond + 16 + SPACE.row + 18,
	tagsTop: SPACE.part + SEC_LINE,
	tagsMeta: SPACE.bond + 18,
	tagsCols: SPACE.row + 18 + SPACE.peer + HAIRLINE,
	tagRow: 41,
	tagPad: 2 * SPACE.peer + HAIRLINE,
	noteTop: SPACE.block,
	noteLine: 24,
	msgTop: SPACE.row,
	msgLine: 28,
	foot: SPACE.section + HAIRLINE + SPACE.row + SPACE.insetCard - MEASURE_SLACK,
	tipHead: 16 + SPACE.bond,
	brand: 20 + SPACE.bond + 18,
	slack: MEASURE_SLACK,
	rows: {
		normal: {
			pad: 2 * SPACE.row + HAIRLINE,
			jacket: 99,
			l2: SPACE.bond + 28,
			l3: SPACE.bond + 26,
			bar: SPACE.peer + 2,
			peer: SPACE.bond + 22,
		},
		compact: {
			pad: 2 * SPACE.peer + HAIRLINE,
			jacket: 81,
			l2: SPACE.bond + 28,
			l3: 26,
			bar: SPACE.bond + 2,
			peer: 22,
		},
	},
};
const TIP_PX = [18, 16, 15];
const RANK_PX = [17, 15];
const SHARP_MAX_H = 6460;

const COPY = {
	en: {
		kindTitle: { b30: "BEST 30", x30: "x30", fc30: "FC30", ct30: "CT30" },
		rks: "RKS",
		rksEyebrow: "Ranking score",
		sdB30: "B30 SD",
		sectionPhi: "Phi · P1–P3",
		sectionPhiNote: "Your best All Perfect charts",
		sectionBest: "Best 27",
		sectionBestNote: "Highest single-chart RKS",
		sectionBest20: "Best 20 · B1–B20",
		sectionBest20Note: "Highest single-chart RKS",
		sectionRecent10: "Recent 10 · R1–R10",
		sectionRecent10Note: "Recent ranked plays counted in RKS",
		generated: "Generated",
		statsRows: ["Clear", "FC", "Phi"],
		legendScore: "Score · Acc",
		legendScorePeer: "Score · Acc · Peers",
		legendScoreRank: "Score · Acc · Rank",
		legendRks: "RKS · Push",
		legendRksOnly: "RKS",
		legendGap: "Over RKS · Push",
		overflow: "OVERFLOW",
		overflowNoteB30: "Not counted in RKS",
		overflowNote: "Beyond the top 30",
		emptySlot: "No Phi (AP) score yet",
		noCharts: "No charts match this mode yet",
		peerAvg: "avg",
		peerB30Avg: "B30 avg",
		analysisB30: "B30 ANALYSIS",
		analysis: "TOP {n} ANALYSIS",
		average: "Avg chart RKS",
		stddev: "Std dev",
		charts: "Charts",
		legendAvg: "Average",
		tagsOtherList: "From all your scores, not this list",
		tip: "TIP",
	},
	zh: {
		kindTitle: { b30: "B30 成绩", x30: "性30", fc30: "FC30", ct30: "越30" },
		rks: "RKS",
		rksEyebrow: "RKS",
		sdB30: "B30 标准差",
		sectionPhi: "Phi · P1–P3",
		sectionPhiNote: "最高的 AP 谱面",
		sectionBest: "Best 27",
		sectionBestNote: "单曲 RKS 最高的 27 张",
		sectionBest20: "Best 20 · B1–B20",
		sectionBest20Note: "单曲 RKS 最高的 20 张",
		sectionRecent10: "Recent 10 · R1–R10",
		sectionRecent10Note: "计入 RKS 的近期排名成绩",
		generated: "生成于",
		statsRows: ["通过", "FC", "Phi"],
		legendScore: "分数 · ACC",
		legendScorePeer: "分数 · ACC · 均值",
		legendScoreRank: "分数 · ACC · 名次",
		legendRks: "RKS · 推分",
		legendRksOnly: "RKS",
		legendGap: "越级 · 推分",
		overflow: "溢出",
		overflowNoteB30: "以下成绩不计入 RKS",
		overflowNote: "前 30 名以外",
		emptySlot: "暂无 Phi 成绩",
		noCharts: "暂无符合条件的成绩",
		peerAvg: "均值",
		peerB30Avg: "B30 均值",
		analysisB30: "B30 数据分析",
		analysis: "前 {n} 数据分析",
		average: "单曲 RKS 均值",
		stddev: "标准差",
		charts: "谱面数",
		legendAvg: "平均线",
		tagsOtherList: "基于全部成绩，而非本列表",
		tip: "提示",
	},
	ja: {
		kindTitle: { b30: "BEST 30", x30: "x30", fc30: "FC30", ct30: "CT30" },
		rks: "RKS",
		rksEyebrow: "RKS",
		sdB30: "B30 SD",
		sectionPhi: "Phi · P1–P3",
		sectionPhiNote: "最高の AP 譜面",
		sectionBest: "Best 27",
		sectionBestNote: "譜面別 RKS の上位",
		sectionBest20: "Best 20 · B1–B20",
		sectionBest20Note: "譜面別 RKS の上位 20 譜面",
		sectionRecent10: "Recent 10 · R1–R10",
		sectionRecent10Note: "RKS に含まれる最近のランク記録",
		generated: "生成日時",
		statsRows: ["クリア", "FC", "Phi"],
		legendScore: "スコア · Acc",
		legendScorePeer: "スコア · Acc · 平均",
		legendScoreRank: "スコア · Acc · 順位",
		legendRks: "RKS · 必要 Acc",
		legendRksOnly: "RKS",
		legendGap: "RKS 差 · 必要 Acc",
		overflow: "枠外",
		overflowNoteB30: "RKS に含まれない",
		overflowNote: "上位 30 位以下",
		emptySlot: "Phi (AP) のスコアはまだありません",
		noCharts: "このモードに該当する譜面はまだありません",
		peerAvg: "平均",
		peerB30Avg: "B30 平均",
		analysisB30: "B30 分析",
		analysis: "上位 {n} 分析",
		average: "譜面 RKS 平均",
		stddev: "標準偏差",
		charts: "譜面数",
		legendAvg: "平均",
		tagsOtherList: "このリストではなく、全スコアから算出",
		tip: "ヒント",
	},
};

export type PortraitCopy = (typeof COPY)["en"];

export function portraitCopy(locale: PhiLocale): PortraitCopy {
	return COPY[locale] ?? COPY.en;
}

type Row = {
	id?: unknown;
	song?: unknown;
	rank?: unknown;
	difficulty?: unknown;
	rks?: unknown;
	score?: unknown;
	acc?: unknown;
	Rating?: unknown;
	illustration?: unknown;
	num?: unknown;
	suggest?: unknown;
	accAvg?: unknown;
	accRank?: unknown;
	accRanks?: unknown;
	cross?: unknown;
	poolKind?: unknown;
	slotLabel?: unknown;
};

export type RankMark = { rankPre: string; rankNum: string; rankPx: number };

export type ChartRowView = RankMark & {
	type: "chart";
	label: string;
	gold: boolean;
	over: boolean;
	ap: boolean;
	ill: string;
	rankCls: string;
	rankText: string;
	constText: string;
	chipPx: number;
	chipThin: boolean;
	titleLines: string[];
	titlePx: number;
	titleLh: number;
	rating: string;
	score: string;
	digits: { c: string; pad: boolean }[];
	acc: string;
	rks: string;
	bar: number;
	push: string;
	pushMuted: boolean;
	pushTier: string;
	peer: string;
	peerDir: "" | "up" | "down";
	peerPx: number;
	peerRanks: RankView[];
};

export type RankView = FittedRank;

export type SectionView = {
	type: "section";
	label: string;
	note: string;
	gold: boolean;
	first: boolean;
};

export type RowView =
	| ChartRowView
	| (RankMark & { type: "empty"; label: string })
	| { type: "overflow"; note: string; first: boolean }
	| SectionView;

export function rankMark(label: string): RankMark {
	const m = /^(\D*?)#?(\d+)$/.exec(label.trim());
	const rankPre = m ? m[1]! : "";
	const rankNum = m ? m[2]! : label.trim();
	return {
		rankPre,
		rankNum,
		rankPx: rankNum.length > 2 ? RANK_NUM_PX.long : RANK_NUM_PX.wide,
	};
}

const CJK =
	/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;
const NO_LINE_START = /^[、。，．・：；！？）」』】〕〉》ー～,.:;!?)\]}]/;
const OPENERS = "([（【「『《〔〈";
const CLOSERS = ")]）】」』》〕〉";
const PHRASE_END = /[,:;!?/，：；！？、／]$/;

export type TitleSplit = { head: string; tail: string; widest: number };

function phraseMarks(chars: string[]) {
	const opens: boolean[] = [];
	const closes: boolean[] = [];
	const depth: number[] = [];
	let brackets = 0;
	let tilde = false;
	let dash = false;
	chars.forEach((ch, i) => {
		depth[i] = brackets + (tilde ? 1 : 0) + (dash ? 1 : 0);
		const prev = chars[i - 1] ?? " ";
		const next = chars[i + 1];
		if (OPENERS.includes(ch)) {
			brackets++;
			opens[i] = true;
		} else if (CLOSERS.includes(ch)) {
			brackets = Math.max(0, brackets - 1);
			closes[i] = true;
		} else if (ch === "~" || ch === "～") {
			if (tilde) closes[i] = true;
			else opens[i] = next !== undefined;
			tilde = !tilde && next !== undefined;
		} else if (ch === "-") {
			if (dash && prev !== " " && (next === undefined || next === " ")) {
				dash = false;
				closes[i] = true;
			} else if (!dash && prev === " " && next !== undefined) {
				dash = true;
				opens[i] = true;
			}
		}
	});
	return { opens, closes, depth };
}

export function titleSplits(text: string, fitEm = 0): TitleSplit[] {
	const chars = [...text];
	const { opens, closes, depth } = phraseMarks(chars);
	const out: (TitleSplit & { cost: number })[] = [];
	for (let i = 1; i < chars.length; i++) {
		const prev = chars[i - 1]!;
		const next = chars[i]!;
		let j = i;
		while (chars[j] === " ") j++;
		let k = i - 1;
		while (k > 0 && chars[k] === " ") k--;
		const atSpace = prev === " " || next === " ";
		const atOpener = opens[j] === true;
		if (!atSpace && !atOpener && !CJK.test(prev) && !CJK.test(next)) continue;
		if (opens[k] || closes[j]) continue;
		const head = chars.slice(0, i).join("").trimEnd();
		const tail = chars.slice(i).join("").trimStart();
		if (!head || !tail || NO_LINE_START.test(tail)) continue;
		const widest = Math.max(textEm(head), textEm(tail));
		const cost =
			Math.max(widest, fitEm) -
			(atSpace ? 1 : 0) -
			(atOpener ? 1.5 : 0) -
			(PHRASE_END.test(head) ? 1 : 0) +
			((depth[j] ?? 0) > 0 ? 1.5 : 0);
		out.push({ head, tail, widest, cost });
	}
	return out
		.sort((a, b) => a.cost - b.cost || a.widest - b.widest)
		.map(({ head, tail, widest }) => ({ head, tail, widest }));
}

export function splitTitle(text: string, fitEm = 0): [string, string] {
	const [best] = titleSplits(text, fitEm);
	return best ? [best.head, best.tail] : [text, ""];
}

export function fitTitle(
	raw: string,
	widthPx: number = GEOMETRY.infoW,
): { lines: string[]; px: number } {
	const text = raw.replace(/\s+/g, " ").trim() || "—";
	const width = widthPx * SLACK;
	const one = fitEm(textEm(text), width, TITLE_MAX_PX);
	if (one >= TITLE_MIN_PX) return { lines: [text], px: one };
	for (const split of titleSplits(text, width / TITLE_MAX_PX)) {
		const two = fitEm(split.widest, width, TITLE_MAX_PX);
		if (two >= TITLE_TWO_MIN_PX)
			return { lines: [split.head, split.tail], px: two };
	}
	return {
		lines: fillTwoLines(text, width / TITLE_TWO_MIN_PX),
		px: TITLE_TWO_MIN_PX,
	};
}

export function fillTwoLines(text: string, lineEm: number): string[] {
	const chars = [...text];
	let cut = 0;
	let em = 0;
	while (cut < chars.length && em + textEm(chars[cut]!) <= lineEm) {
		em += textEm(chars[cut]!);
		cut++;
	}
	const prev = chars[cut - 1] ?? " ";
	const next = chars[cut] ?? " ";
	const atBreak =
		prev === " " || next === " " || CJK.test(prev) || CJK.test(next);
	const space = chars.slice(0, cut).lastIndexOf(" ");
	if (
		!atBreak &&
		space > 0 &&
		textEm(chars.slice(0, space).join("")) >= lineEm * 0.5
	)
		cut = space;
	const first = chars.slice(0, cut).join("").trimEnd();
	const rest = chars.slice(cut).join("").trim();
	return rest ? [first, truncateEm(rest, lineEm)] : [first];
}

export function breakHtmlAt(html: string, index: number): string {
	let seen = 0;
	let i = 0;
	while (i < html.length) {
		if (html[i] === "<") {
			const end = html.indexOf(">", i);
			if (end < 0) break;
			i = end + 1;
			continue;
		}
		if (seen >= index) return `${html.slice(0, i)}<br>${html.slice(i)}`;
		const entity = /^&(?:#\d+|[a-z]+);/i.exec(html.slice(i, i + 12));
		const piece = entity
			? entity[0]
			: String.fromCodePoint(html.codePointAt(i) ?? 32);
		i += piece.length;
		seen += [...decodeEntities(piece)].length;
	}
	return html;
}

export function splitName(text: string): [string, string] {
	const chars = [...text];
	const half = textEm(text) / 2;
	let em = 0;
	let cut = 0;
	while (cut < chars.length - 1 && em + textEm(chars[cut]!) / 2 < half) {
		em += textEm(chars[cut]!);
		cut++;
	}
	cut = Math.max(1, cut);
	const mid: [string, string] = [
		chars.slice(0, cut).join(""),
		chars.slice(cut).join(""),
	];
	const [head, tail] = splitTitle(text);
	const widest = (pair: [string, string]) =>
		Math.max(textEm(pair[0]), textEm(pair[1]));
	return tail && widest([head, tail]) <= widest(mid) + 2 ? [head, tail] : mid;
}

export function fitPlayerName(
	raw: string,
	widthPx: number = GEOMETRY.nameW,
): { px: number; multi: boolean; html: string } {
	const html = raw.replace(/\s*\n\s*/g, " ").trim();
	const lines = nameLines(html);
	const width = widthPx * BOLD_SLACK;
	if (!lines.length) return { px: NAME_MAX_PX, multi: false, html: "—" };
	if (lines.length > 1) {
		const widest = Math.max(...lines.map(textEm));
		const px = Math.min(
			fitEm(widest, width, NAME_WRAP_MAX_PX),
			Math.floor((2 * NAME_WRAP_MAX_PX) / lines.length),
		);
		if (px >= SMALL_MIN_PX) return { px, multi: true, html };
	}
	const single = lines.length === 1;
	const text = lines.join(" ");
	const one = fitEm(textEm(text), width, NAME_MAX_PX);
	if (one >= NAME_MIN_PX)
		return { px: one, multi: false, html: single ? html : escapeHtml(text) };
	const [head, tail] = splitName(text);
	const two = fitEm(
		Math.max(textEm(head), textEm(tail)),
		width,
		NAME_WRAP_MAX_PX,
	);
	if (two >= NAME_WRAP_MIN_PX) {
		const lead = decodeEntities(html.replace(/<[^>]*>/g, "")).search(/\S/);
		const at = Math.max(0, lead) + [...text].length - [...tail].length;
		return {
			px: two,
			multi: true,
			html: single
				? breakHtmlAt(html, at)
				: `${escapeHtml(head)}<br>${escapeHtml(tail)}`,
		};
	}
	const cut = fillTwoLines(text, width / NAME_WRAP_MIN_PX);
	return {
		px: NAME_WRAP_MIN_PX,
		multi: cut.length > 1,
		html: cut.map(escapeHtml).join("<br>"),
	};
}

export function peerAverage(
	accAvg: unknown,
	acc: number | undefined,
	vt: PortraitCopy,
): { texts: string[]; dir: "" | "up" | "down" } {
	const none = { texts: [], dir: "" as const };
	if (accAvg == null || accAvg === "") return none;
	const dir = (value: number) =>
		acc == null
			? ("" as const)
			: acc >= value
				? ("up" as const)
				: ("down" as const);
	const avg = (value: number, label: string) => {
		const pct = `${value.toFixed(2)}%`;
		return { texts: [`${label} ${pct}`, pct], dir: dir(value) };
	};
	if (typeof accAvg === "number")
		return Number.isFinite(accAvg) ? avg(accAvg, vt.peerAvg) : none;
	const s = String(accAvg).trim();
	const m = /^(B?Avg):\s*(-?\d+(?:\.\d+)?)%?$/i.exec(s);
	if (m)
		return avg(
			Number(m[2]),
			m[1]!.toLowerCase() === "bavg" ? vt.peerB30Avg : vt.peerAvg,
		);
	if (/^-?\d+(?:\.\d+)?$/.test(s)) return avg(Number(s), vt.peerAvg);
	const top = /(Top\s+[\d.]+%)/i.exec(s);
	return { texts: top && top[1] !== s ? [s, top[1]!] : [s], dir: "" };
}

export function fitSmall(
	texts: string[],
	widthPx: number,
): { text: string; px: number } {
	const width = Math.max(0, widthPx * SLACK);
	for (const text of texts) {
		const px = fitEm(textEm(text), width, SMALL_MAX_PX);
		if (px >= SMALL_MIN_PX) return { text, px };
	}
	const last = texts[texts.length - 1] ?? "";
	return { text: truncateEm(last, width / SMALL_MIN_PX), px: SMALL_MIN_PX };
}

export function fitChip(text: string): { px: number; thin: boolean } {
	const em = textEm(text);
	const bold = fitEm(em, GEOMETRY.chipTextW * BOLD_SLACK, CHIP_MAX_PX);
	if (bold >= CHIP_MIN_PX) return { px: bold, thin: false };
	return { px: CHIP_MIN_PX, thin: true };
}

export function scoreDigits(score: string): { c: string; pad: boolean }[] {
	if (!/^\d{1,7}$/.test(score)) return [];
	const padded = score.padStart(7, "0");
	return [...padded].map((c, i) => ({ c, pad: i < 7 - score.length }));
}

export function fitRank(
	parts: RankParts,
	widthPx: number = GEOMETRY.infoW,
): RankView {
	const { rankTagGapW, rankGapW, rankPctGapW } = GEOMETRY;
	return fitRankLine(
		parts,
		widthPx * SLACK,
		RANK_PX,
		{ tag: rankTagGapW, of: rankGapW, pct: rankPctGapW },
		1 / BOLD_SLACK,
	);
}

function chartRow(
	row: Row,
	opts: {
		label: string;
		gold: boolean;
		over: boolean;
		showPush: boolean;
		vt: PortraitCopy;
	},
): ChartRowView {
	const rank = String(row.rank ?? "");
	const rating = String(row.Rating ?? "");
	const score = num(row.score);
	const acc = num(row.acc);
	const title = fitTitle(String(row.song ?? row.id ?? ""));
	const accText = acc == null ? "—" : `${acc.toFixed(4)}%`;
	const suggest = typeof row.suggest === "string" ? row.suggest.trim() : "";
	const perfect = (score ?? 0) >= 1e6 || (acc ?? 0) >= 100;
	const push = opts.showPush && !perfect ? suggest : "";
	const pushMuted = Boolean(push) && !push.endsWith("%");
	const ranks = rankLines(row);
	const peer = ranks.length
		? { texts: [], dir: "" as const }
		: peerAverage(row.accAvg, acc, opts.vt);
	let peerText = "";
	let peerPx = SMALL_MAX_PX;
	if (peer.texts.length) {
		const { infoW, peerMarkW } = GEOMETRY;
		const fit = fitSmall(peer.texts, infoW - (peer.dir ? peerMarkW : 0));
		peerText = fit.text;
		peerPx = fit.px;
	}
	const rankText = rank || "?";
	const constText = fixed(row.difficulty, 1, "");
	const scoreText = score == null ? "—" : String(Math.round(score));
	const chip = fitChip(`${rankText} ${constText}`.trim());
	return {
		type: "chart",
		label: opts.label,
		...rankMark(opts.label),
		gold: opts.gold,
		over: opts.over,
		ap: perfect,
		ill: typeof row.illustration === "string" ? row.illustration : "",
		rankCls: RANKS.has(rank) ? rank.toLowerCase() : "unknown",
		rankText,
		constText,
		chipPx: chip.px,
		chipThin: chip.thin,
		titleLines: title.lines,
		titlePx: title.px,
		titleLh: Math.round(title.px * TITLE_LH),
		rating: RATINGS.has(rating) ? rating : "",
		score: scoreText,
		digits: scoreDigits(scoreText),
		acc: accText,
		rks: str(row.cross) || fixed(row.rks, 4),
		bar: num(row.rks) ?? 0,
		push,
		pushMuted,
		pushTier: push && !pushMuted ? pushTier(push) : "",
		peer: peerText,
		peerDir: peerText ? peer.dir : "",
		peerPx,
		peerRanks: ranks.map((r) => fitRank(r)),
	};
}

function fillBars(rows: RowView[]): RowView[] {
	const charts = rows.filter((r): r is ChartRowView => r.type === "chart");
	const { lo, hi } = barRange(charts.map((r) => r.bar));
	for (const r of charts) r.bar = barFill(r.bar, lo, hi);
	return rows;
}

export function buildRows(
	data: { phi?: unknown; b19_list?: unknown; poolMode?: unknown },
	kind: CardKind,
	vt: PortraitCopy,
): RowView[] {
	const out: RowView[] = [];
	const section = (label: string, note: string, gold: boolean) =>
		out.push({ type: "section", label, note, gold, first: !out.length });
	const phiraPool = kind === "b30" && data.poolMode === "phira";
	const hasPhi = !phiraPool && Array.isArray(data.phi);
	const phi = hasPhi ? (data.phi as (Row | undefined)[]) : [];
	const best = Array.isArray(data.b19_list) ? (data.b19_list as Row[]) : [];
	const crossList = kind === "ct30";
	const showPush = kind === "b30" || crossList;
	if (phiraPool) {
		const bestRows = best.filter(
			(r) => r && typeof r === "object" && r.poolKind === "best",
		);
		const recentRows = best.filter(
			(r) => r && typeof r === "object" && r.poolKind === "recent",
		);
		const overRows = best.filter(
			(r) =>
				r &&
				typeof r === "object" &&
				r.poolKind !== "best" &&
				r.poolKind !== "recent",
		);
		if (bestRows.length) section(vt.sectionBest20, vt.sectionBest20Note, false);
		bestRows.forEach((row, i) => {
			out.push(
				chartRow(row, {
					label: str(row.slotLabel) || `B${i + 1}`,
					gold: false,
					over: false,
					showPush,
					vt,
				}),
			);
		});
		if (recentRows.length)
			section(vt.sectionRecent10, vt.sectionRecent10Note, true);
		recentRows.forEach((row, i) => {
			out.push(
				chartRow(row, {
					label: str(row.slotLabel) || `R${i + 1}`,
					gold: true,
					over: false,
					showPush,
					vt,
				}),
			);
		});
		if (overRows.length) {
			out.push({ type: "overflow", note: vt.overflowNoteB30, first: false });
			overRows.forEach((row, i) => {
				out.push(
					chartRow(row, {
						label: `#${num(row.num) ?? bestRows.length + recentRows.length + i + 1}`,
						gold: false,
						over: true,
						showPush,
						vt,
					}),
				);
			});
		}
		return fillBars(out);
	}
	if (hasPhi) {
		section(vt.sectionPhi, vt.sectionPhiNote, true);
		for (let i = 0; i < Math.max(3, phi.length); i++) {
			const row = phi[i];
			const label = `P${i + 1}`;
			if (row && typeof row === "object")
				out.push(
					chartRow(row, { label, gold: true, over: false, showPush, vt }),
				);
			else out.push({ type: "empty", label, ...rankMark(label) });
		}
		if (best.length) section(vt.sectionBest, vt.sectionBestNote, false);
	}
	const limit = crossList ? Number.POSITIVE_INFINITY : hasPhi ? 27 : 30;
	best.forEach((row, i) => {
		if (!row || typeof row !== "object") return;
		if (i === limit)
			out.push({
				type: "overflow",
				note: kind === "b30" ? vt.overflowNoteB30 : vt.overflowNote,
				first: !out.length,
			});
		out.push(
			chartRow(row, {
				label: `#${num(row.num) ?? i + 1}`,
				gold: false,
				over: i >= limit,
				showPush,
				vt,
			}),
		);
	});
	return fillBars(out);
}

type HistogramIn = {
	slots?: {
		label?: unknown;
		rks?: unknown;
		kind?: unknown;
		height?: unknown;
	}[];
	ticks?: { label?: unknown; position?: unknown }[];
	average?: unknown;
	stddev?: unknown;
	averagePosition?: unknown;
	count?: unknown;
};

export function buildHistogram(h: HistogramIn, kind: CardKind) {
	const slots = Array.isArray(h.slots) ? h.slots : [];
	const { plotW, plotH, xLabelW } = GEOMETRY;
	const n = slots.length;
	if (n < 3) return null;
	const step = plotW / n;
	const barW = Math.max(4, Math.min(30, Math.round(step * 0.62)));
	const relabel = (label: string) =>
		kind === "b30" ? label : label.replace(/^B/, "#");
	const bars = slots.map((slot, i) => ({
		left: Math.round(i * step + (step - barW) / 2),
		width: barW,
		height: Math.max(
			2,
			Math.round((Math.min(100, num(slot.height) ?? 0) / 100) * plotH),
		),
		gold: slot.kind === "phi",
	}));
	const ticks = (Array.isArray(h.ticks) ? h.ticks : []).map((tick) => {
		const bottom = Math.round(((num(tick.position) ?? 0) / 100) * plotH);
		return {
			bottom,
			labelBottom: bottom - 11,
			label: String(tick.label ?? ""),
		};
	});
	const xLabels: {
		center: number;
		left: number;
		align: "start" | "center" | "end";
		text: string;
		gold: boolean;
	}[] = [];
	const minGap = 44;
	slots.forEach((slot, i) => {
		const label = String(slot.label ?? "");
		const index = Number(label.replace(/^\D+/, ""));
		const firstOfKind = i === 0 || slots[i - 1]?.kind !== slot.kind;
		const wanted =
			firstOfKind || i === n - 1 || (slot.kind !== "phi" && index % 5 === 0);
		if (!wanted) return;
		const center = Math.round(i * step + step / 2);
		const prev = xLabels[xLabels.length - 1];
		if (prev && center - prev.center < minGap) {
			if (i !== n - 1) return;
			xLabels.pop();
		}
		const bar = bars[i]!;
		const align =
			center - xLabelW / 2 < 0
				? "start"
				: center + xLabelW / 2 > plotW
					? "end"
					: "center";
		xLabels.push({
			center,
			left:
				align === "start"
					? bar.left
					: align === "end"
						? bar.left + bar.width - xLabelW
						: center - xLabelW / 2,
			align,
			text: relabel(label),
			gold: slot.kind === "phi",
		});
	});
	const phiCount = slots.filter((s) => s.kind === "phi").length;
	const bestCount = n - phiCount;
	const isPhiraRecent = slots.some(
		(s) => s.kind === "phi" && /^R\d+$/i.test(String(s.label ?? "").trim()),
	);
	return {
		bars,
		ticks,
		xLabels,
		avgBottom: Math.round(
			(Math.min(100, Math.max(0, num(h.averagePosition) ?? 0)) / 100) * plotH,
		),
		legendPhi: phiCount
			? isPhiraRecent
				? `R1–R${phiCount}`
				: `P1–P${phiCount}`
			: "",
		legendBest: bestCount
			? kind === "b30"
				? `B1–B${bestCount}`
				: `#1–#${bestCount}`
			: "",
	};
}

type TagIn = {
	name?: unknown;
	shown?: unknown;
	slight?: unknown;
	faint?: unknown;
};

export function tagNameLines(name: string, px: number): string[] {
	const text = name.replace(/\s+/g, " ").trim() || "—";
	const lineEm = (GEOMETRY.tagNameW * SLACK) / px;
	if (textEm(text) <= lineEm) return [text];
	const split = titleSplits(text, lineEm).find((s) => s.widest <= lineEm);
	return split ? [split.head, split.tail] : fillTwoLines(text, lineEm);
}

type TagRow = {
	rank: number;
	lines: string[];
	value: string;
	slight: boolean;
	faint: boolean;
};

export function buildTags(strongRaw: unknown, weakRaw: unknown) {
	const list = (raw: unknown) =>
		(Array.isArray(raw) ? (raw as TagIn[]) : []).slice(0, 5).map((tag) => ({
			name: String(tag?.name ?? ""),
			shown: String(tag?.shown ?? ""),
			slight: tag?.slight === true,
			faint: tag?.faint === true,
		}));
	const strongIn = list(strongRaw);
	const weakIn = list(weakRaw);
	const widest = Math.max(
		0,
		...[...strongIn, ...weakIn].map((t) => textEm(t.name)),
	);
	const px = widest * 22 <= GEOMETRY.tagNameW * SLACK ? 22 : 20;
	const rows = (tags: typeof strongIn): TagRow[] =>
		tags.map((tag, i) => ({
			rank: i + 1,
			lines: tagNameLines(tag.name, px),
			value: tag.shown || "—",
			slight: tag.slight,
			faint: tag.faint,
		}));
	const strong = rows(strongIn);
	const weak = rows(weakIn);
	const pairs = Array.from(
		{ length: Math.max(strong.length, weak.length) },
		(_, i) => ({
			strong: strong[i] ?? null,
			weak: weak[i] ?? null,
			lines: Math.max(strong[i]?.lines.length ?? 0, weak[i]?.lines.length ?? 0),
		}),
	);
	return { px, strong, weak, pairs };
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export function buildAnalysis(
	raw: unknown,
	kind: CardKind,
	vt: PortraitCopy,
	tagTitle = "",
) {
	if (!raw || typeof raw !== "object") return null;
	const a = raw as {
		histogram?: HistogramIn;
		tagAnalysis?: {
			insufficient?: unknown;
			strong?: unknown;
			weak?: unknown;
		} | null;
		showTags?: unknown;
		tagMeta?: unknown;
		tagPoolNote?: unknown;
		tagMessage?: unknown;
	};
	const h = a.histogram ?? {};
	const count = num(h.count) ?? (Array.isArray(h.slots) ? h.slots.length : 0);
	if (!count) return null;
	const tags = a.tagAnalysis;
	const tagsOk = Boolean(tags && !tags.insufficient);
	const tagList = buildTags(
		tagsOk ? tags?.strong : [],
		tagsOk ? tags?.weak : [],
	);
	const { strong, weak } = tagList;
	const poolNote = str(a.tagPoolNote);
	return {
		title:
			kind === "b30"
				? vt.analysisB30
				: vt.analysis.replace("{n}", String(count)),
		average: fixed(h.average, 4),
		stddev: `±${fixed(h.stddev, 2)}`,
		count: String(count),
		hist: buildHistogram(h, kind),
		showTags: a.showTags === true,
		tagsOk: tagsOk && (strong.length > 0 || weak.length > 0),
		tagMeta: str(a.tagMeta),
		tagMetaWraps:
			Boolean(str(a.tagMeta)) &&
			textEm(tagTitle.toUpperCase()) * 14 +
				[...tagTitle].length * 3 +
				24 +
				textEm(str(a.tagMeta)) * 15 >
				GEOMETRY.panelW,
		tagNote: poolNote || (kind === "b30" ? "" : vt.tagsOtherList),
		tagMessage: str(a.tagMessage),
		tagPx: tagList.px,
		tagLh: lineH(tagList.px, 1.2),
		strong,
		weak,
		tagPairs: tagList.pairs,
	};
}

export function buildStats(raw: unknown, vt: PortraitCopy) {
	if (!Array.isArray(raw) || !raw.length) return null;
	const list = raw.slice(0, 4) as Record<string, unknown>[];
	const cols = list.map((s) => {
		const title = String(s?.title ?? "");
		return { title, cls: RANKS.has(title) ? title.toLowerCase() : "unknown" };
	});
	const rows = (["cleared", "fc", "phi"] as const).map((key, i) => ({
		label: vt.statsRows[i]!,
		cls: key,
		cells: list.map((s) => String(num(s?.[key]) ?? 0)),
	}));
	return { cols, rows };
}

export type Chip = { lines: string[]; px: number };

const chipLh = (px: number) => Math.round(px * 1.25);
const chipW = (chip: Chip) =>
	Math.max(0, ...chip.lines.map(textEm)) * chip.px + GEOMETRY.chipPadW;
const chipH = (chip: Chip) =>
	chip.lines.length * chipLh(chip.px) + HEIGHTS.chipPad;

export function buildChips(raw: unknown): (Chip & { lh: number })[] {
	if (!Array.isArray(raw)) return [];
	const { kickerW, chipPadW } = GEOMETRY;
	const room = (kickerW - chipPadW) * SLACK;
	const fit = (em: number) => fitEm(em, room, KICKER_PX);
	return raw
		.map((s) => String(s ?? "").trim())
		.filter(Boolean)
		.slice(0, 4)
		.map((text) => {
			const px = fit(textEm(text));
			if (px >= KICKER_MIN_PX) return { lines: [text], px };
			const lineEm = room / KICKER_MIN_PX;
			const split = titleSplits(text, lineEm).find((s) => s.widest <= lineEm);
			return split
				? {
						lines: [split.head, split.tail],
						px: Math.max(KICKER_MIN_PX, fit(split.widest)),
					}
				: { lines: fillTwoLines(text, lineEm), px: KICKER_MIN_PX };
		})
		.map((chip) => ({ ...chip, lh: chipLh(chip.px) }));
}

export function chipsHeight(chips: Chip[]): number {
	if (!chips.length) return 0;
	const { kickerW, kickerGap } = GEOMETRY;
	const lines = [0];
	let room = kickerW;
	for (const chip of chips) {
		const w = chipW(chip);
		if (w > room + 0.5 && lines[lines.length - 1]! > 0) {
			lines.push(0);
			room = kickerW;
		}
		lines[lines.length - 1] = Math.max(lines[lines.length - 1]!, chipH(chip));
		room -= w + kickerGap;
	}
	return (
		HEIGHTS.chipsTop +
		lines.reduce((sum, h) => sum + h, 0) +
		(lines.length - 1) * HEIGHTS.chipLineGap
	);
}

type ViewParts = {
	chips: Chip[];
	namePx: number;
	nameHtml: string;
	meta: boolean;
	stats: ReturnType<typeof buildStats>;
	rows: RowView[];
	analysis: ReturnType<typeof buildAnalysis>;
	tip: FittedTip;
};

const lineH = (px: number, lh: number) => Math.round(px * lh);

export function chartRowHeight(r: ChartRowView, compact = false): number {
	const row = compact ? HEIGHTS.rows.compact : HEIGHTS.rows.normal;
	const sub = r.peerRanks.length + (r.peer ? 1 : 0);
	const text =
		r.titleLines.length * r.titleLh +
		row.l2 +
		row.l3 +
		sub * row.peer +
		row.bar;
	return row.pad + Math.max(row.jacket, text);
}

export function estimateHeight(v: ViewParts, compact = false): number {
	const H = HEIGHTS;
	const row = compact ? H.rows.compact : H.rows.normal;
	const lines = Math.max(1, nameLines(v.nameHtml).length);
	const name = lines * lineH(v.namePx, NAME_LH);
	let h =
		H.headTop +
		H.mast +
		chipsHeight(v.chips) +
		H.rksTop +
		H.rks +
		H.byTop +
		Math.max(H.avatar, name + (v.meta ? H.meta : 0));
	if (v.stats) h += H.stats;
	h += H.listTop;
	const charts = v.rows.filter((r) => r.type === "chart").length;
	const lead = v.rows[0]?.type;
	if (charts)
		h += H.legend + (lead === "chart" || lead === "empty" ? SPACE.row : 0);
	for (const r of v.rows) {
		if (r.type === "chart") h += chartRowHeight(r, compact);
		else if (r.type === "empty") h += row.pad + row.jacket;
		else h += r.first && !charts ? H.sectionFirst : H.section;
	}
	if (!charts) h += H.none;
	const a = v.analysis;
	if (a) {
		h +=
			H.analysisTop + H.analysisHead + H.summary + (a.hist ? H.histogram : 0);
		if (a.showTags) {
			h += H.tagsTop + (a.tagMetaWraps ? H.tagsMeta : 0);
			if (a.tagsOk) {
				h += H.tagsCols;
				for (const pair of a.tagPairs)
					h += Math.max(H.tagRow, pair.lines * lineH(a.tagPx, 1.2) + H.tagPad);
				if (a.tagNote)
					h +=
						H.noteTop +
						Math.ceil((textEm(a.tagNote) * 15) / GEOMETRY.panelW) * H.noteLine;
			} else {
				const msg =
					Math.ceil((textEm(a.tagMessage) * 18) / GEOMETRY.panelW) || 1;
				h += H.msgTop + msg * H.msgLine;
			}
		}
	}
	const tip = v.tip.lines.length
		? H.tipHead + v.tip.lines.length * lineH(v.tip.px, 1.4)
		: 0;
	return Math.round(h + H.foot + Math.max(H.brand, tip) + H.slack);
}

export function wantsCompact(v: ViewParts): boolean {
	return (
		estimateHeight(v) > SHARP_MAX_H && estimateHeight(v, true) <= SHARP_MAX_H
	);
}

export function eyebrow(vt: PortraitCopy, kind: CardKind): string {
	const titles = vt.kindTitle as Record<string, string>;
	const title = titles[kind] ?? vt.kindTitle.b30;
	return `${kind === "x30" ? title : title.toUpperCase()} · ${vt.rksEyebrow.toUpperCase()}`;
}

export function buildView(
	data: CardData,
	ctx: VariantContext,
	now = new Date(),
) {
	const vt = portraitCopy(ctx.locale);
	const kind: CardKind = ctx.kind;
	const user = (data.gameuser ?? {}) as {
		avatar?: unknown;
		avatarSrc?: unknown;
		ChallengeMode?: unknown;
		ChallengeModeRank?: unknown;
		rks?: unknown;
		data?: unknown;
		PlayerId?: unknown;
	};
	const nameHtml = String(user.PlayerId ?? "");
	const name = fitPlayerName(nameHtml);
	const mode = num(user.ChallengeMode);
	const level = num(user.ChallengeModeRank);
	const sd = num(data.rksStddev);
	const titles = vt.kindTitle as Record<string, string>;
	const title = titles[kind] ?? vt.kindTitle.b30;
	const rows = buildRows(data, kind, vt);
	const charts = rows.filter((row) => row.type === "chart");
	const hasRank = charts.some((row) => row.peerRanks.length);
	const dataSize = str(user.data);
	const challenge =
		level != null && level > 0 && mode != null && mode >= 0 && mode <= 5
			? { mode: String(Math.floor(mode)), level: String(level) }
			: null;
	const shownData = dataSize === "0KiB" ? "" : dataSize;
	const parts: ViewParts = {
		chips: buildChips(data.chips),
		namePx: name.px,
		nameHtml: name.html,
		meta: Boolean(challenge || shownData),
		stats: data.hideRecordStats === true ? null : buildStats(data.stats, vt),
		rows,
		analysis: buildAnalysis(
			data.b30Analysis,
			kind,
			vt,
			cardCopy(ctx.locale).tagAbility,
		),
		tip: portraitTip(data.tips, ctx.catalog?.tips),
	};
	return {
		vt,
		pv: {
			...parts,
			kind,
			title,
			eyebrow: eyebrow(vt, kind),
			compact: wantsCompact(parts),
			date: str(data.Date),
			dataSize: shownData,
			avatar: str(user.avatar),
			avatarSrc: str(user.avatarSrc),
			nameMulti: name.multi,
			nameLh: lineH(name.px, NAME_LH),
			rks: fixed(user.rks, 4),
			sd: kind === "b30" && sd != null && sd > 0 ? `±${sd.toFixed(2)}` : "",
			challenge,
			legendScore: hasRank
				? vt.legendScoreRank
				: charts.some((row) => row.peer)
					? vt.legendScorePeer
					: vt.legendScore,
			legendRks:
				kind === "b30"
					? vt.legendRks
					: kind === "ct30"
						? vt.legendGap
						: vt.legendRksOnly,
			noCharts: !charts.length,
			noChartsText:
				kind === "ct30" ? cardCopy(ctx.locale).ctEmpty : vt.noCharts,
			tipLh: lineH(parts.tip.px, 1.4),
			generated: fCompute.formatDate(now, "YYYY/MM/DD hh:mm"),
		},
	};
}

export function portraitTip(tips: unknown, catalogTips?: string[]): FittedTip {
	return fitTip(pickTip(tips, catalogTips), GEOMETRY.tipW * SLACK, TIP_PX, 2);
}

export const variant: CardVariant = {
	tpl: "b19-portrait",
	width: GEOMETRY.cardW,
	prepare: (data, ctx) => ({ ...data, ...buildView(data, ctx) }),
};
