import { cardCopy, fill, type PhiLocale } from "../card-i18n.ts";
import { fCompute } from "../fcompute.ts";
import { escapeHtml } from "../html.ts";
import { fitEm, splitTwoLines, textEm } from "../text-fit.ts";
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
import { splitTitle } from "./b19-portrait.ts";
import {
	type FittedRank,
	fitRankLine,
	GRADES,
	levelClass,
	num,
	paddedScore,
	richTextLines,
	str,
	truncateEm,
} from "./shared.ts";
import type { CardData, CardVariant, VariantContext } from "./types.ts";

export { paddedScore, pushTier, richTextLines, truncateEm };

const WIDTH = 1200;
const CONTENT_W = WIDTH - 2 * SPACE.insetPage;

export const COLS = {
	rank: 64,
	ill: 136,
	score: 96,
	acc: 104,
	rks: 112,
	push: 104,
};
const NUMS_W = SPACE.row + COLS.score + 2 * SPACE.group + COLS.acc + COLS.rks;
const SONG_X = COLS.rank + SPACE.row + COLS.ill + SPACE.block;
export const TITLE_W = {
	push: CONTENT_W - SONG_X - NUMS_W - SPACE.group - COLS.push,
	wide: CONTENT_W - SONG_X - NUMS_W,
};
export type Density = "roomy" | "dense";
const ROW_PAD = {
	roomy: 2 * SPACE.row + HAIRLINE,
	dense: 2 * SPACE.bond + HAIRLINE,
};
export const DENSITY = {
	roomy: {
		titleMax: 21,
		oneLineMin: 17,
		titleMin: 14,
		rank: { wide: 44, long: 32 },
		pad: ROW_PAD.roomy,
		meta: SPACE.bond + 26,
		row: 76 + ROW_PAD.roomy,
	},
	dense: {
		titleMax: 19,
		oneLineMin: 15,
		titleMin: 13,
		rank: { wide: 34, long: 26 },
		pad: ROW_PAD.dense,
		meta: SPACE.bond + 22,
		row: 56 + ROW_PAD.dense,
	},
} as const;
const TITLE_LH = 1.2;
const SEC_LINE = 16 + SPACE.row + HAIRLINE;
const HIST_COL_H = 14 + SPACE.bond + 44 + SPACE.block + 180 + SPACE.bond + 12;
const TAGS_COL_H =
	20 + SPACE.row + 16 + SPACE.peer + HAIRLINE + 5 * 34 + SPACE.block + 2 * 17;
const ANA_H = SPACE.row + Math.max(HIST_COL_H, TAGS_COL_H);
const FOOT_H = HAIRLINE + SPACE.row + 43 + SPACE.insetPage - MEASURE_SLACK;
export const TABLE_H = {
	sharpMax: 3480,
	top: SPACE.insetPage,
	mast: 26,
	hero: SPACE.row + 124,
	by: SPACE.block + 60,
	desc: SPACE.block + 20,
	ledgerTop: SPACE.section,
	cols: 40,
	sec: SPACE.part + SEC_LINE,
	note: 58,
	ana: ANA_H,
	analysis: SPACE.section + SEC_LINE + ANA_H,
	footBox: FOOT_H,
	foot: SPACE.section + FOOT_H,
	slack: MEASURE_SLACK,
};
export const HERO = {
	contentW: CONTENT_W,
	avatar: 60 + SPACE.block,
	rule: 2 * SPACE.block + HAIRLINE,
	badge: 76,
	dataIcon: 20 + SPACE.peer,
	dataPx: 16,
	nameMinW: 200,
};
const NAME_MAX_PX = 34;
const NAME_MULTI_PX = 24;
const NAME_MIN_PX = 18;
const TIP_W = 700;
const TIP_PX = [15, 14, 13];
const RANK_W = 204;
const RANK_PX = [12, 11, 10];
const RANK_SIDE_W = 196;
const RANK_GAP = { tag: SPACE.bond, of: SPACE.bond, pct: SPACE.peer };
export const HIST = { plotH: 180, gutter: 56, fullW: CONTENT_W, tagsW: 640 };
const TAG_LIST_MAX = 5;
const TAG_NAME_W = 124;
const AVG_W = 104;
const AVG_MAX_PX = 12;
const AVG_MIN_PX = 10;

const COPY = {
	en: {
		title: { b30: "Best 30", x30: "x30", fc30: "FC30", ct30: "CT30" },
		rksEyebrow: "Ranking score",
		desc: {
			b30: "3 Phi charts + Best 27 make up your RKS",
			x30: "",
			fc30: "",
			ct30: "Played charts above your RKS that are not in your B30, hardest first.",
		},
		saved: "Save date",
		rks: "RKS",
		sdB30: "B30 SD",
		statClear: "Clear",
		statFc: "FC",
		statPhi: "Phi",
		colRank: "#",
		colSong: "Song",
		colLevel: "Level",
		colScore: "Score",
		colAcc: "Acc",
		colRks: "RKS",
		colGap: "Over RKS",
		colPush: "Push acc",
		avgAll: "peer avg",
		avgB30: "B30 avg",
		avgTop: "top % · all / B30",
		avgRank: "Rank",
		pushKey: { easy: "easy", mid: "mid", hard: "hard" },
		bandPhi: "Phi · P1–P3",
		bandPhiDesc: "Your best All Perfect charts",
		bandBest: "Best 27",
		bandBestDesc: "Highest single-chart RKS",
		phiraDesc: "Best 20 + Recent 10 make up your Phira RKS",
		bandBest20: "Best 20 · B1–B20",
		bandBest20Desc: "Highest single-chart RKS",
		bandRecent10: "Recent 10 · R1–R10",
		bandRecent10Desc: "Recent ranked plays counted in RKS",
		emptyPhi: "No Phi chart yet",
		overflow: "Overflow",
		overflowB30: "Not counted toward RKS",
		overflowTop: "Below the top 30",
		filled: "{n} of {cap} slots filled",
		noRows: "No matching scores yet",
		analysis: "Analysis",
		distribution: "RKS distribution",
		stddev: "Std dev",
		avgTag: "AVG",
		legendOf: "{range} of top {n}",
		tip: "Tip",
		generated: "Generated",
	},
	zh: {
		title: { b30: "Best 30 成绩", x30: "性30", fc30: "FC30", ct30: "越30" },
		rksEyebrow: "RKS",
		desc: {
			b30: "3 个 Phi 谱面 + 最佳 27 构成你的 RKS",
			x30: "",
			fc30: "",
			ct30: "打过、定数高于 RKS 但没进 B30 的谱面，按定数从高到低。",
		},
		saved: "存档时间",
		rks: "RKS",
		sdB30: "B30 标准差",
		statClear: "通过",
		statFc: "FC",
		statPhi: "Phi",
		colRank: "#",
		colSong: "曲目",
		colLevel: "难度",
		colScore: "分数",
		colAcc: "ACC",
		colRks: "RKS",
		colGap: "越级",
		colPush: "推分 ACC",
		avgAll: "玩家均值",
		avgB30: "B30 均值",
		avgTop: "前 % · 全部 / B30",
		avgRank: "名次",
		pushKey: { easy: "易", mid: "中", hard: "难" },
		bandPhi: "Phi · P1–P3",
		bandPhiDesc: "最高的 AP 谱面",
		bandBest: "Best 27",
		bandBestDesc: "单曲 RKS 最高的 27 张",
		phiraDesc: "最佳 20 + 最近 10 构成你的 Phira RKS",
		bandBest20: "Best 20 · B1–B20",
		bandBest20Desc: "单曲 RKS 最高的 20 张",
		bandRecent10: "Recent 10 · R1–R10",
		bandRecent10Desc: "计入 RKS 的近期排名成绩",
		emptyPhi: "暂无 Phi 谱面",
		overflow: "溢出",
		overflowB30: "不计入 RKS",
		overflowTop: "前 30 之外",
		filled: "已填充 {n} / {cap}",
		noRows: "暂无符合条件的成绩",
		analysis: "数据分析",
		distribution: "RKS 分布",
		stddev: "标准差",
		avgTag: "平均",
		legendOf: "前 {n} 中的 {range}",
		tip: "提示",
		generated: "生成于",
	},
	ja: {
		title: { b30: "Best 30", x30: "x30", fc30: "FC30", ct30: "CT30" },
		rksEyebrow: "RKS",
		desc: {
			b30: "Phi 3 譜面 + Best 27 で RKS が決まります",
			x30: "",
			fc30: "",
			ct30: "プレイ済みで定数が RKS より高く、B30 に入っていない譜面。定数の高い順。",
		},
		saved: "保存日",
		rks: "RKS",
		sdB30: "B30 SD",
		statClear: "クリア",
		statFc: "FC",
		statPhi: "Phi",
		colRank: "#",
		colSong: "曲名",
		colLevel: "難易度",
		colScore: "スコア",
		colAcc: "Acc",
		colRks: "RKS",
		colGap: "RKS 差",
		colPush: "必要 Acc",
		avgAll: "全体平均",
		avgB30: "B30 平均",
		avgTop: "上位 % · 全体 / B30",
		avgRank: "順位",
		pushKey: { easy: "易", mid: "中", hard: "難" },
		bandPhi: "Phi · P1–P3",
		bandPhiDesc: "最高の AP 譜面",
		bandBest: "Best 27",
		bandBestDesc: "譜面別 RKS の上位",
		phiraDesc: "Best 20 + Recent 10 で Phira RKS が決まります",
		bandBest20: "Best 20 · B1–B20",
		bandBest20Desc: "譜面別 RKS の上位 20 譜面",
		bandRecent10: "Recent 10 · R1–R10",
		bandRecent10Desc: "RKS に含まれる最近のランク記録",
		emptyPhi: "Phi 譜面はまだありません",
		overflow: "枠外",
		overflowB30: "RKS に含まれない",
		overflowTop: "上位 30 位以下",
		filled: "{cap} 枠中 {n} 枠使用",
		noRows: "該当するスコアはありません",
		analysis: "分析",
		distribution: "RKS 分布",
		stddev: "標準偏差",
		avgTag: "平均",
		legendOf: "上位 {n} 中の {range}",
		tip: "ヒント",
		generated: "生成日時",
	},
} satisfies Record<PhiLocale, unknown>;

export type TableCopy = (typeof COPY)["en"];
type TableKind = keyof TableCopy["title"];

export function tableCopy(locale: PhiLocale): TableCopy {
	return COPY[locale] ?? COPY.en;
}

type LooseRow = {
	song?: unknown;
	rank?: unknown;
	difficulty?: unknown;
	rks?: unknown;
	score?: unknown;
	acc?: unknown;
	Rating?: unknown;
	illustration?: unknown;
	suggest?: unknown;
	accAvg?: unknown;
	accRank?: unknown;
	accRanks?: unknown;
	cross?: unknown;
	poolKind?: unknown;
	slotLabel?: unknown;
	num?: unknown;
};

export type FittedTitle = { lines: string[]; px: number; clip: boolean };

export function fitTitle(
	title: string,
	widthPx: number,
	density: Density = "roomy",
): FittedTitle {
	const d = DENSITY[density];
	const text = title.trim() || "—";
	const one = fitEm(textEm(text), widthPx, d.titleMax);
	if (one >= d.oneLineMin) return { lines: [text], px: one, clip: false };
	const phrase = splitTitle(text, widthPx / d.titleMax);
	const [a, b] = phrase[1] ? phrase : splitTwoLines(text);
	if (!b)
		return {
			lines: [text],
			px: Math.max(one, d.titleMin),
			clip: one < d.titleMin,
		};
	const two = fitEm(Math.max(textEm(a), textEm(b)), widthPx, d.titleMax);
	if (two >= d.titleMin) return { lines: [a, b], px: two, clip: false };
	const budget = (widthPx / d.titleMin) * 1.85;
	return { lines: [truncateEm(text, budget)], px: d.titleMin, clip: true };
}

export function titleLh(px: number): number {
	return Math.round(px * TITLE_LH);
}

export function rowHeight(
	title: { lines: string[]; px: number; clip: boolean },
	density: Density,
): number {
	const d = DENSITY[density];
	const lines = title.clip ? 2 : title.lines.length;
	return Math.max(d.row, d.pad + lines * titleLh(title.px) + d.meta);
}

export function fitName(
	html: string,
	widthPx: number,
): { px: number; clip: boolean } {
	const lines = richTextLines(html);
	if (!lines.length) return { px: NAME_MAX_PX, clip: false };
	const max = lines.length > 1 ? NAME_MULTI_PX : NAME_MAX_PX;
	const bold = /<b>/i.test(html) ? 1.1 : 1;
	const px = fitEm(Math.max(...lines.map(textEm)) * bold, widthPx, max);
	return px < NAME_MIN_PX
		? { px: NAME_MIN_PX, clip: true }
		: { px, clip: false };
}

export function nameWidth(opts: {
	challenge: boolean;
	dataText: string;
}): number {
	const h = HERO;
	const data = opts.dataText
		? h.rule + h.dataIcon + Math.ceil(textEm(opts.dataText) * h.dataPx * 1.1)
		: 0;
	const badge = opts.challenge ? h.rule + h.badge : 0;
	return Math.max(h.nameMinW, h.contentW - h.avatar - badge - data);
}

export type PeerAvg = {
	dir: "up" | "down" | "";
	text: string;
	isNum: boolean;
	px: number;
};

function fitPeerText(candidates: string[], widthPx: number) {
	for (const text of candidates) {
		const px = fitEm(textEm(text), widthPx, AVG_MAX_PX);
		if (px >= AVG_MIN_PX) return { text, px };
	}
	const last = candidates.at(-1) || "";
	return {
		text: truncateEm(last, widthPx / AVG_MIN_PX),
		px: AVG_MIN_PX,
	};
}

export function peerAvg(
	accAvg: unknown,
	acc: number,
	widthPx = AVG_W,
): PeerAvg | undefined {
	if (accAvg == null || accAvg === "") return;
	const raw = typeof accAvg === "number" ? `${accAvg}` : str(accAvg).trim();
	if (!raw) return;
	const m = /^(?:B?Avg:\s*)?(\d+(?:\.\d+)?)%?$/i.exec(raw);
	if (m) {
		const value = Number(m[1]);
		return {
			dir: acc >= value ? "up" : "down",
			text: `${value.toFixed(4)}%`,
			isNum: true,
			px: AVG_MAX_PX,
		};
	}
	const top = /^Top\s+(\S+%)\s*\/\s*(\S+%)$/i.exec(raw);
	const rank = /^(#[\d,]+)\s*(\/\s*[\d,]+)\s*·\s*(Top\s+\S+%)$/i.exec(raw);
	const candidates = top
		? [`${top[1]} / ${top[2]}`]
		: rank
			? [
					`${rank[1]} ${rank[2]} · ${rank[3]}`,
					`${rank[1]} · ${rank[3]}`,
					rank[3]!,
				]
			: [raw.replace(/\s+/g, " ")];
	return { dir: "", isNum: false, ...fitPeerText(candidates, widthPx) };
}

export function avgLabel(
	rows: { accAvg?: unknown; accRank?: unknown; accRanks?: unknown }[],
	copy: TableCopy,
): string {
	if (rows.some((r) => rankLines(r).length)) return copy.avgRank;
	const sample = rows.map((r) => str(r.accAvg).trim()).find(Boolean) || "";
	if (/^#/.test(sample)) return copy.avgRank;
	if (/^top/i.test(sample)) return copy.avgTop;
	if (/^bavg/i.test(sample)) return copy.avgB30;
	return copy.avgAll;
}

export type TableRank = FittedRank;

export function fitRank(parts: RankParts, widthPx = RANK_W): TableRank {
	return fitRankLine(parts, widthPx, RANK_PX, RANK_GAP, 1.1);
}

export function chipTexts(chips: unknown): string[] {
	if (!Array.isArray(chips)) return [];
	return chips.map((raw) => str(raw).trim()).filter(Boolean);
}

export type TableRow = {
	type: "row";
	cls: string;
	rankPre: string;
	rankNum: string;
	rankPx: number;
	bar: number;
	rowH: number;
	empty: boolean;
	ill: string;
	lines: string[];
	titlePx: number;
	titleLh: number;
	titleClip: boolean;
	level: string;
	lv: string;
	constant: string;
	grade: string;
	scoreLead: string;
	score: string;
	acc: string;
	accAp: boolean;
	rks: string;
	push: string;
	pushTier: string;
	pushText: string;
	avg?: PeerAvg;
	peerRank?: TableRank;
	peerRankSide?: TableRank;
};

export type TableItem =
	| TableRow
	| { type: "band"; cls: string; label: string; desc: string }
	| { type: "divider"; label: string; desc: string }
	| { type: "note"; text: string };

function songRow(
	row: LooseRow,
	opts: {
		phi: boolean;
		index: number;
		over: boolean;
		zebra: boolean;
		titleW: number;
		noPush: string;
		density: Density;
		rankPre?: string;
		rankNum?: string;
	},
): TableRow {
	const rank = str(row.rank);
	const acc = num(row.acc);
	const score = paddedScore(row.score);
	const title = fitTitle(str(row.song), opts.titleW, opts.density);
	const suggest = str(row.suggest).trim();
	const pushable = /^\d+(?:\.\d+)?%$/.test(suggest);
	const grade = str(row.Rating);
	const ranks = rankLines(row);
	const cls = [
		opts.phi ? "is-phi" : "",
		opts.over ? "is-over" : "",
		opts.zebra ? "is-alt" : "",
	]
		.filter(Boolean)
		.join(" ");
	const rankNum = opts.rankNum ?? String(opts.index + 1);
	return {
		type: "row",
		cls,
		rankPre: opts.rankPre ?? (opts.phi ? "P" : "#"),
		rankNum,
		rankPx: rankNumPx(rankNum, opts.density),
		bar: num(row.rks),
		rowH: rowHeight(title, opts.density),
		empty: false,
		ill: str(row.illustration),
		lines: title.lines,
		titlePx: title.px,
		titleLh: titleLh(title.px),
		titleClip: title.clip,
		level: rank || "?",
		lv: levelClass(rank),
		constant: num(row.difficulty).toFixed(1),
		grade: GRADES.has(grade) ? grade : "",
		scoreLead: score.lead,
		score: score.rest,
		acc: `${acc.toFixed(4)}%`,
		accAp: acc >= 100,
		rks: str(row.cross) || num(row.rks).toFixed(4),
		push: pushable ? suggest : "",
		pushTier: pushable ? pushTier(suggest) : "",
		pushText: pushable ? "" : opts.noPush,
		...(ranks.length
			? {
					peerRank: fitRank(ranks[0]!),
					...(ranks[1] ? { peerRankSide: fitRank(ranks[1], RANK_SIDE_W) } : {}),
				}
			: { avg: peerAvg(row.accAvg, acc) }),
	};
}

export function rankNumPx(rankNum: string, density: Density = "roomy"): number {
	const px = DENSITY[density].rank;
	return rankNum.length > 2 ? px.long : px.wide;
}

export function rksBars(items: TableItem[]): void {
	const rows = items.filter((it): it is TableRow => it.type === "row");
	const { lo, hi } = barRange(rows.map((r) => r.bar));
	for (const r of rows) r.bar = barFill(r.bar, lo, hi);
}

function emptyPhiRow(
	index: number,
	zebra: boolean,
	label: string,
	density: Density,
): TableRow {
	const px = density === "dense" ? 15 : 16;
	return {
		type: "row",
		cls: `is-phi is-empty${zebra ? " is-alt" : ""}`,
		rankPre: "P",
		rankNum: String(index + 1),
		rankPx: rankNumPx("1", density),
		bar: 0,
		rowH: DENSITY[density].row,
		empty: true,
		ill: "",
		lines: [label],
		titlePx: px,
		titleLh: titleLh(px),
		titleClip: false,
		level: "",
		lv: "none",
		constant: "",
		grade: "",
		scoreLead: "",
		score: "",
		acc: "",
		accAp: false,
		rks: "",
		push: "",
		pushTier: "",
		pushText: "",
	};
}

export function tableItems(
	data: { phi?: unknown; b19_list?: unknown; poolMode?: unknown },
	kind: TableKind,
	copy: TableCopy,
	noPush: string,
	noRows = copy.noRows,
	density: Density = "roomy",
): {
	items: TableItem[];
	rows: LooseRow[];
	hasPush: boolean;
	mainCount: number;
} {
	const crossList = kind === "ct30";
	const phiraPool = kind === "b30" && data.poolMode === "phira";
	const hasPhi = !phiraPool && kind === "b30" && Array.isArray(data.phi);
	const hasPush = kind === "b30" || crossList;
	const titleW = hasPush ? TITLE_W.push : TITLE_W.wide;
	const phi = hasPhi ? (data.phi as unknown[]).slice(0, 3) : [];
	const best = (Array.isArray(data.b19_list) ? data.b19_list : []).filter(
		(r): r is LooseRow => Boolean(r && typeof r === "object"),
	);
	const items: TableItem[] = [];
	const rows: LooseRow[] = [];
	if (phiraPool) {
		const bestRows = best.filter((r) => r.poolKind === "best");
		const recentRows = best.filter((r) => r.poolKind === "recent");
		const overRows = best.filter(
			(r) => r.poolKind !== "best" && r.poolKind !== "recent",
		);
		items.push({
			type: "band",
			cls: "is-best",
			label: copy.bandBest20,
			desc: copy.bandBest20Desc,
		});
		bestRows.forEach((row, i) => {
			rows.push(row);
			items.push(
				songRow(row, {
					phi: false,
					index: i,
					over: false,
					zebra: i % 2 === 1,
					titleW,
					noPush,
					density,
					rankPre: "B",
					rankNum: String(i + 1),
				}),
			);
		});
		if (!bestRows.length) items.push({ type: "note", text: noRows });
		else if (bestRows.length < 20)
			items.push({
				type: "note",
				text: fill(copy.filled, { n: bestRows.length, cap: 20 }),
			});
		items.push({
			type: "band",
			cls: "is-phi",
			label: copy.bandRecent10,
			desc: copy.bandRecent10Desc,
		});
		recentRows.forEach((row, i) => {
			rows.push(row);
			items.push(
				songRow(row, {
					phi: true,
					index: i,
					over: false,
					zebra: i % 2 === 1,
					titleW,
					noPush,
					density,
					rankPre: "R",
					rankNum: String(i + 1),
				}),
			);
		});
		if (!recentRows.length) items.push({ type: "note", text: noRows });
		else if (recentRows.length < 10)
			items.push({
				type: "note",
				text: fill(copy.filled, { n: recentRows.length, cap: 10 }),
			});
		if (overRows.length) {
			items.push({
				type: "divider",
				label: copy.overflow,
				desc: copy.overflowB30,
			});
			overRows.forEach((row, i) => {
				rows.push(row);
				const n = num(row.num) || bestRows.length + recentRows.length + i + 1;
				items.push(
					songRow(row, {
						phi: false,
						index: n - 1,
						over: true,
						zebra: i % 2 === 1,
						titleW,
						noPush,
						density,
						rankPre: "#",
						rankNum: String(n),
					}),
				);
			});
		}
		rksBars(items);
		return {
			items,
			rows,
			hasPush,
			mainCount: bestRows.length + recentRows.length,
		};
	}
	const cutoff = crossList ? Number.POSITIVE_INFINITY : hasPhi ? 27 : 30;
	if (hasPhi) {
		items.push({
			type: "band",
			cls: "is-phi",
			label: copy.bandPhi,
			desc: copy.bandPhiDesc,
		});
		for (let i = 0; i < 3; i++) {
			const row = phi[i];
			if (row && typeof row === "object") {
				rows.push(row as LooseRow);
				items.push(
					songRow(row as LooseRow, {
						phi: true,
						index: i,
						over: false,
						zebra: i % 2 === 1,
						titleW,
						noPush,
						density,
					}),
				);
			} else items.push(emptyPhiRow(i, i % 2 === 1, copy.emptyPhi, density));
		}
		items.push({
			type: "band",
			cls: "is-best",
			label: copy.bandBest,
			desc: copy.bandBestDesc,
		});
	}
	best.forEach((row, i) => {
		if (i === cutoff)
			items.push({
				type: "divider",
				label: copy.overflow,
				desc: hasPhi ? copy.overflowB30 : copy.overflowTop,
			});
		rows.push(row);
		const over = i >= cutoff;
		items.push(
			songRow(row, {
				phi: false,
				index: i,
				over,
				zebra: (over ? i - cutoff : i) % 2 === 1,
				titleW,
				noPush,
				density,
			}),
		);
	});
	if (!best.length) items.push({ type: "note", text: noRows });
	else if (!crossList && best.length < cutoff)
		items.push({
			type: "note",
			text: fill(copy.filled, { n: best.length, cap: cutoff }),
		});
	rksBars(items);
	return { items, rows, hasPush, mainCount: Math.min(best.length, cutoff) };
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

type TagIn = {
	name?: unknown;
	shown?: unknown;
	slight?: unknown;
	faint?: unknown;
};

type AnalysisIn = {
	histogram?: HistogramIn;
	showTags?: unknown;
	tagMeta?: unknown;
	tagPoolNote?: unknown;
	tagMessage?: unknown;
	tagAnalysis?: {
		totalVotes?: unknown;
		strong?: TagIn[];
		weak?: TagIn[];
		insufficient?: unknown;
	} | null;
};

function tagList(list: TagIn[] | undefined) {
	return (Array.isArray(list) ? list : [])
		.filter((tag) => tag && str(tag.name))
		.slice(0, TAG_LIST_MAX)
		.map((tag, i) => ({
			rank: String(i + 1),
			name: str(tag.name),
			value: str(tag.shown),
			slight: tag.slight === true,
			faint: tag.faint === true,
		}));
}

export function tagFontPx(names: string[]): number {
	const em = Math.max(0, ...names.map(textEm));
	return Math.max(12, fitEm(em, TAG_NAME_W, 15));
}

export type AnalysisCopy = {
	slotsUnit: string;
	validVotes: string;
	tagInsufficient: string;
};

export function analysisView(
	raw: unknown,
	opts: {
		hasPhi: boolean;
		phiraPool?: boolean;
		copy: TableCopy;
		t: AnalysisCopy;
		mainCount?: number;
	},
) {
	if (!raw || typeof raw !== "object") return null;
	const a = raw as AnalysisIn;
	const h = a.histogram || {};
	const slots = Array.isArray(h.slots) ? h.slots : [];
	if (!slots.length) return null;
	const showTags = a.showTags === true;
	const plotW = (showTags ? HIST.tagsW : HIST.fullW) - HIST.gutter;
	const bestSlots = slots.filter((slot) => slot.kind !== "phi").length;
	const truncated = !opts.hasPhi && bestSlots < (opts.mainCount ?? 0);
	const cap = truncated ? slots.length : Math.max(slots.length, 30);
	const slotW = Math.floor((plotW / cap) * 100) / 100;
	const barW = Math.max(6, Math.min(24, Math.round(slotW * 0.62)));
	const px = (pct: unknown) =>
		Math.round((Math.min(100, Math.max(0, num(pct))) / 100) * HIST.plotH);
	const bars = slots.map((slot) => {
		const phi = slot.kind === "phi";
		const label = str(slot.label);
		return {
			cls: phi ? "is-phi" : "is-best",
			h: Math.max(3, px(slot.height)),
			label: phi ? label : label.replace(/^B/, ""),
		};
	});
	for (let i = slots.length; i < cap; i++)
		bars.push({ cls: "is-empty", h: 2, label: "" });
	const hasPhiBars = bars.some((b) => b.cls === "is-phi");
	const phiBarCount = bars.filter((b) => b.cls === "is-phi").length;
	const bestRange = opts.phiraPool ? `B1–B${bestSlots}` : `#1–#${bestSlots}`;
	const legend = opts.phiraPool
		? [
				...(bestSlots ? [{ cls: "is-best", text: bestRange }] : []),
				...(hasPhiBars ? [{ cls: "is-phi", text: `R1–R${phiBarCount}` }] : []),
			]
		: [
				...(hasPhiBars ? [{ cls: "is-phi", text: "P1–P3" }] : []),
				{
					cls: "is-best",
					text: truncated
						? fill(opts.copy.legendOf, {
								range: bestRange,
								n: opts.mainCount ?? 0,
							})
						: bestRange,
				},
			];
	const ta = a.tagAnalysis;
	const strong = tagList(ta?.strong);
	const weak = tagList(ta?.weak);
	const insufficient = !ta || ta.insufficient === true;
	const tags = showTags
		? {
				meta:
					str(a.tagMeta).trim() ||
					(ta ? `${opts.t.validVotes} ${Math.round(num(ta.totalVotes))}` : ""),
				strong,
				weak,
				px: tagFontPx([...strong, ...weak].map((tag) => tag.name)),
				insufficient,
				message: insufficient
					? str(a.tagMessage).trim() || opts.t.tagInsufficient
					: "",
				note: insufficient ? "" : str(a.tagPoolNote).trim(),
			}
		: null;
	return {
		title: opts.hasPhi ? opts.copy.analysis : opts.copy.distribution,
		average: num(h.average).toFixed(4),
		stddev: num(h.stddev).toFixed(4),
		count: `${Math.round(num(h.count, slots.length))}${opts.t.slotsUnit}`,
		plotW,
		slotW,
		barW,
		bars,
		ticks: (Array.isArray(h.ticks) ? h.ticks : []).map((tick) => ({
			label: str(tick.label),
			bottom: px(tick.position),
		})),
		avgBottom: px(h.averagePosition),
		legend,
		tags,
	};
}

export function tipView(tip: string): FittedTip {
	return fitTip(tip, TIP_W, TIP_PX, 2);
}

export function pushKey(items: TableItem[], copy: TableCopy) {
	const tiers = (["easy", "mid", "hard"] as const).filter((tier) =>
		items.some((it) => it.type === "row" && it.pushTier === tier),
	);
	return tiers.length
		? (["easy", "mid", "hard"] as const).map((tier, i) => ({
				tier,
				text: copy.pushKey[tier],
				sep: i > 0,
			}))
		: [];
}

export function edgeRows(items: TableItem[]): TableItem[] {
	return items.map((it, i) => {
		if (it.type !== "row") return it;
		const next = items[i + 1]?.type;
		const first = items[i - 1]?.type !== "row";
		const last = next !== "row" && next !== "note";
		if (!first && !last) return it;
		return {
			...it,
			cls: `${it.cls}${first ? " is-first" : ""}${last ? " is-last" : ""}`,
			rowH: it.rowH + (Number(first) + Number(last)) * SPACE.bond,
		};
	});
}

export function tableHeight(view: {
	desc: string;
	items: TableItem[];
	analysis: unknown;
}): number {
	const H = TABLE_H;
	let h =
		H.top +
		H.mast +
		H.hero +
		H.by +
		(view.desc ? H.desc : 0) +
		H.ledgerTop +
		H.cols;
	for (const it of view.items) {
		if (it.type === "row") h += it.rowH;
		else if (it.type === "note") h += H.note;
		else h += H.sec;
	}
	if (view.analysis) h += H.analysis;
	return h + H.foot + H.slack;
}

export function eyebrow(copy: TableCopy, kind: TableKind): string {
	const title = copy.title[kind];
	return `${kind === "x30" ? title : title.toUpperCase()} · ${copy.rksEyebrow.toUpperCase()}`;
}

function tableKind(kind: string): TableKind {
	return kind === "x30" || kind === "fc30" || kind === "ct30" ? kind : "b30";
}

export function prepareTable(
	data: CardData,
	ctx: Pick<VariantContext, "kind" | "locale"> & { tips?: string[] },
	now = new Date(),
) {
	const kind = tableKind(
		typeof data.cardKind === "string" ? data.cardKind : ctx.kind,
	);
	const copy = tableCopy(ctx.locale);
	const t = cardCopy(ctx.locale);
	const user = (data.gameuser || {}) as Record<string, unknown>;
	const stats = (Array.isArray(data.stats) ? data.stats : []) as Record<
		string,
		unknown
	>[];
	const showStats = data.hideRecordStats !== true && stats.length > 0;
	const nameHtml = str(user.PlayerId).trim() || escapeHtml(t.guest);
	const challengeRank = Math.round(num(user.ChallengeModeRank));
	const rawData = str(user.data).trim();
	const dataText = rawData && rawData !== "0KiB" ? rawData : "";
	const nameW = nameWidth({
		challenge: challengeRank > 0,
		dataText,
	});
	const name = fitName(nameHtml, nameW);
	const sd = num(data.rksStddev);
	const noRows = kind === "ct30" ? t.ctEmpty : copy.noRows;
	const roomy = tableItems(data, kind, copy, t.noPush, noRows);
	const hasAvg = roomy.rows.some(
		(r) => rankLines(r).length || (r.accAvg != null && r.accAvg !== ""),
	);
	const phiraPool = kind === "b30" && data.poolMode === "phira";
	const hasPhi = !phiraPool && kind === "b30" && Array.isArray(data.phi);
	const analysis = analysisView(data.b30Analysis, {
		hasPhi,
		phiraPool,
		mainCount: roomy.mainCount,
		copy,
		t: {
			slotsUnit: t.histSlotsUnit,
			validVotes: t.validVotes,
			tagInsufficient: t.tagInsufficient,
		},
	});
	const desc = phiraPool ? copy.phiraDesc : copy.desc[kind];
	const fits = (b: { items: TableItem[] }) =>
		tableHeight({ desc, items: b.items, analysis }) <= TABLE_H.sharpMax;
	const dense = fits(roomy)
		? null
		: tableItems(data, kind, copy, t.noPush, noRows, "dense");
	const density: Density = dense && fits(dense) ? "dense" : "roomy";
	const picked = density === "dense" && dense ? dense : roomy;
	const { rows, hasPush } = picked;
	const edged = density === "dense" ? edgeRows(picked.items) : picked.items;
	const items = fits({ items: edged }) ? edged : picked.items;
	return {
		kind,
		copy: kind === "ct30" ? { ...copy, colRks: copy.colGap } : copy,
		title: copy.title[kind],
		desc,
		density,
		chips: chipTexts(data.chips),
		saved: str(data.Date),
		avatar: str(user.avatar),
		avatarSrc: str(user.avatarSrc),
		nameHtml,
		namePx: name.px,
		nameClip: name.clip,
		nameW,
		eyebrow: eyebrow(copy, kind),
		rks: num(user.rks).toFixed(4),
		sd: kind === "b30" && sd > 0 ? `±${sd.toFixed(2)}` : "",
		sdLabel: copy.sdB30,
		challenge:
			challengeRank > 0
				? { mode: Math.round(num(user.ChallengeMode)), rank: challengeRank }
				: null,
		dataText,
		stats: showStats
			? stats.slice(0, 4).map((s) => ({
					title: str(s.title),
					lv: levelClass(str(s.title)),
					cleared: String(Math.round(num(s.cleared))),
					fc: String(Math.round(num(s.fc))),
					phi: String(Math.round(num(s.phi))),
				}))
			: [],
		hasPush,
		pushKey: hasPush ? pushKey(items, copy) : [],
		hasAvg,
		avgLabel: hasAvg ? avgLabel(rows, copy) : "",
		items,
		analysis,
		tagCopy: {
			title: t.tagAbility,
			strong: t.strongTags,
			weak: t.weakTags,
			tip: t.tagTip,
			histTitle: t.histTitle,
			avgRks: t.avgRks,
		},
		tip: tipView(pickTip(data.tips, ctx.tips)),
		generated: fCompute.formatDate(now, "YYYY/MM/DD hh:mm"),
	};
}

export const variant: CardVariant = {
	tpl: "b19-table",
	width: WIDTH,
	prepare: (data, ctx) => ({
		...data,
		bt: prepareTable(data, { ...ctx, tips: ctx.catalog?.tips }),
	}),
};
