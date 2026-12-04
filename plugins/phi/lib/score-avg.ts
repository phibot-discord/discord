import { logger } from "../../../src/logger.ts";
import type { Kv } from "../../../src/sdk/index.ts";
import {
	type ChartTagJsonFetch,
	chartTagJsonFetchOnce,
	withChartTagBudget,
} from "./chart-tags-api.ts";
import {
	apiSongId,
	clampAcc,
	fetchAccRanks,
	fmtCount,
	fmtTopPercent,
	LB_ROW_BUDGET_MS,
	type AccRankRow as LbRankRow,
	LeaderboardError,
	peekRankRows,
	placeUser,
	type RankDim,
	type RankQuery,
	type RankRowsResult,
	type RksBand,
	rankKey,
	rankRows,
} from "./leaderboard.ts";
import { TtlLru } from "./lru.ts";
import type { RankBandShow, RankScope } from "./notes.ts";

export { apiSongId };

type AccAvgCell = { accAvg: number | null; count?: number };
type AccAvgMap = Record<
	string,
	Record<string, AccAvgCell | undefined> | undefined
>;

type AccRankRow = {
	songId?: string;
	rank?: string;
	acc?: number;
	topPercent?: number | null;
	better?: number;
	total?: number;
};
type AccRankMap = {
	all?: AccRankRow[];
	b30?: AccRankRow[];
};

export type AccRankBadge = {
	scope: "all" | "band";
	tag?: string;
	show?: RankBandShow;
	pos: string;
	of: string;
	pct: string;
	rank: number;
	total: number;
	percent: number;
	tied: number;
	ap: boolean;
};

export type ScoreAvgSong = {
	id: string;
	rank: string;
	acc: number;
	accAvg?: string | number;
	accKind?: string;
	accRank?: AccRankBadge;
	accRanks?: AccRankBadge[];
};

type B19AvgOption = {
	avgType?: string;
	color?: string;
	db?: Pick<Kv, "get" | "set">;
	owner?: string;
	rankScope?: RankScope;
	rankBandShow?: RankBandShow;
	budgetMs?: number;
};

export function rksAvgBand(comRks: number) {
	const rks = Number.isFinite(comRks) ? comRks : 0;
	const lo = Math.max(0, Math.floor((rks - 0.05) * 20 + 1e-9));
	const hi = Math.max(0, Math.floor((rks + 0.05) * 20 + 1e-9));
	return { minRks: lo / 20, maxRks: hi / 20 };
}

export function rankBand(comRks: number): RksBand {
	return rksAvgBand(comRks);
}

export function rksAvgBandUp(comRks: number) {
	const rks = Number.isFinite(comRks) ? comRks : 0;
	const lo = Math.max(0, Math.floor((rks - 0.05) * 20 + 1e-9) + 2);
	const hi = Math.max(0, Math.ceil((rks + 0.05) * 20 - 1e-9) + 2);
	return { minRks: lo / 20, maxRks: hi / 20 };
}

// phib19 reports some failures as HTTP 200 `{error}`
function unwrapData<T>(raw: unknown): T | null {
	if (!raw || typeof raw !== "object" || "error" in raw) return null;
	const nested = "data" in raw ? (raw as { data: unknown }).data : raw;
	if (!nested || typeof nested !== "object") return null;
	return nested as T;
}

export async function fetchAllSongAccAvg(
	params: { songIds: string[]; minRks: number; maxRks: number },
	fetchJson: ChartTagJsonFetch = chartTagJsonFetchOnce,
) {
	return unwrapData<AccAvgMap>(
		await fetchJson("/get/scoreList/allAccAvg", {
			method: "POST",
			body: JSON.stringify(params),
		}),
	);
}

async function fetchAllSongAccRank(params: {
	queries: RankQuery[];
	dimension: RankDim[];
	minRks: number;
	maxRks: number;
}): Promise<AccRankMap | null> {
	const { queries, dimension, ...band } = params;
	const res = await fetchAccRanks(queries, { dims: dimension, band });
	const top = (rows: Array<LbRankRow | null> | undefined) =>
		rows?.map((row) =>
			row && row.total > 0
				? { ...row, topPercent: (row.better / row.total) * 100 }
				: {},
		);
	return { all: top(res.all), b30: top(res.b30) };
}

function lookupAccAvg(map: AccAvgMap, id: string, rank: string) {
	const cell =
		map[id]?.[rank] ||
		map[apiSongId(id)]?.[rank] ||
		(id.endsWith(".0") ? map[id.slice(0, -2)]?.[rank] : undefined);
	const n = cell?.accAvg;
	if (n == null || Number.isNaN(Number(n))) return;
	return Number(n);
}

function formatAvg(accAvg: number, prefix: string) {
	return `${prefix} ${accAvg.toFixed(4)}%`;
}

export function applyAccAvgMap(
	rows: Array<ScoreAvgSong | undefined | null>,
	map: AccAvgMap,
	opts: {
		low: string;
		high: string;
		prefix: string;
		stopAfter?: number;
	},
) {
	let allHigher = true;
	for (let i = 0; i < rows.length; i++) {
		if (opts.stopAfter != null && i >= opts.stopAfter && allHigher) break;
		const x = rows[i];
		if (!x || x.rank === "LEGACY") continue;
		const accAvg = lookupAccAvg(map, x.id, x.rank);
		if (accAvg == null) continue;
		x.accAvg = formatAvg(accAvg, opts.prefix);
		if (x.acc < accAvg) {
			allHigher = false;
			x.accKind = opts.low;
		} else {
			x.accKind = opts.high;
		}
	}
	return allHigher;
}

export function applyAccRank(
	rows: ScoreAvgSong[],
	res: AccRankMap,
	kind: string,
) {
	for (let i = 0; i < rows.length; i++) {
		const x = rows[i];
		if (!x || x.rank === "LEGACY") continue;
		const topAll = res.all?.[i]?.topPercent;
		const topB30 = res.b30?.[i]?.topPercent;
		if (
			topAll != null &&
			!Number.isNaN(topAll) &&
			topB30 != null &&
			!Number.isNaN(topB30)
		) {
			x.accKind = kind;
			x.accAvg = `Top ${topAll.toFixed(2)}% / ${topB30.toFixed(2)}%`;
		}
	}
}

// Without it the two populations' badges look alike
export const RANK_BAND_TAG = "±0.05";

function rankBadge(
	acc: number,
	row: LbRankRow | undefined,
	scope: AccRankBadge["scope"],
	opts: { tag?: string; show?: RankBandShow } = {},
): AccRankBadge | undefined {
	const place = placeUser(acc, row);
	if (!place) return;
	return {
		scope,
		...(opts.tag ? { tag: opts.tag } : {}),
		...(opts.show ? { show: opts.show } : {}),
		pos: `#${fmtCount(place.rank)}`,
		of: `/ ${fmtCount(place.of)}`,
		pct: `${place.ap ? "AP" : "Top"} ${fmtTopPercent(place.percent)}%`,
		rank: place.rank,
		total: place.of,
		percent: place.percent,
		tied: place.tied,
		ap: place.ap,
	};
}

function badgeText(b: AccRankBadge) {
	const parts = [
		b.show === "percent" ? "" : `${b.pos} ${b.of}`,
		b.show === "place" ? "" : b.pct,
	].filter(Boolean);
	return `${b.tag ? `${b.tag} ` : ""}${parts.join(" · ")}`;
}

function applyRowRanks(
	rows: Array<ScoreAvgSong | undefined | null>,
	ranks: Map<string, LbRankRow> | undefined,
	band?: { ranks: Map<string, LbRankRow>; range: RksBand; show?: RankBandShow },
) {
	for (const x of rows) {
		if (!x || x.rank === "LEGACY") continue;
		const q = { songId: x.id, rank: x.rank, acc: x.acc };
		const badges = [
			ranks && rankBadge(x.acc, ranks.get(rankKey(q)), "all"),
			band &&
				rankBadge(x.acc, band.ranks.get(rankKey(q, band.range)), "band", {
					tag: RANK_BAND_TAG,
					show: band.show ?? "place",
				}),
		].filter((b): b is AccRankBadge => Boolean(b));
		if (!badges.length) continue;
		x.accKind = "Rank";
		x.accRank = badges[0];
		x.accRanks = badges;
		x.accAvg = badges.map(badgeText).join(" | ");
	}
}

function uniqueSongIds(lists: Array<Array<ScoreAvgSong | undefined | null>>) {
	const ids = new Set<string>();
	for (const list of lists) {
		for (const row of list) {
			if (row?.id) ids.add(apiSongId(row.id));
		}
	}
	return [...ids];
}

function topKind(color?: string) {
	switch (color) {
		case "red":
			return "Lower";
		case "gold":
			return "Higher";
		case "blue":
			return "Hyper";
		case "green":
			return "Finished";
		default:
			return "Finished";
	}
}

type ScoreAvgFetchers = {
	allAccAvg?: typeof fetchAllSongAccAvg;
	allAccRank?: typeof fetchAllSongAccRank;
	rankRows?: (
		queries: RankQuery[],
		opts: { db?: Pick<Kv, "get" | "set">; owner?: string; band?: RksBand },
	) => Promise<RankRowsResult>;
	peekRankRows?: (queries: RankQuery[], band?: RksBand) => RankRowsResult;
};

// The same B30 is re-rendered per count, quality and language: cache answers, and failures briefly
const AVG_TTL_MS = 10 * 60 * 1000;
const AVG_FAIL_TTL_MS = 90 * 1000;
const AVG_MAX = 128;
const avgMem = new TtlLru<Promise<unknown>>(AVG_MAX);

function avgKey(name: string, params: object) {
	return `${name}|${JSON.stringify(params, (_k, v) =>
		Array.isArray(v) && v.every((x) => typeof x === "string")
			? [...v].sort()
			: v,
	)}`;
}

// Resolves to null on any failure, never rejects
export function memo<P extends object, R>(
	name: string,
	fn: (params: P) => Promise<R | null>,
): (params: P) => Promise<R | null> {
	return (params) => {
		const key = avgKey(name, params);
		const hit = avgMem.get(key);
		if (hit) return hit as Promise<R | null>;
		let busy = false;
		const value: Promise<R | null> = fn(params)
			.catch((err) => {
				busy = err instanceof LeaderboardError && err.code === "busy";
				logger.warn(
					`${name} failed: ${err instanceof Error ? err.message : err}`,
				);
				return null;
			})
			.then((res) => {
				if (res == null && avgMem.peek(key) === value) {
					// A full local queue says nothing about phib19: the next render asks again
					if (busy) avgMem.delete(key);
					else avgMem.set(key, Promise.resolve(null), AVG_FAIL_TTL_MS);
				}
				return res;
			});
		avgMem.set(key, value, AVG_TTL_MS);
		return value;
	};
}

export function resetScoreAvgMemForTest() {
	avgMem.clear();
}

const cachedAllAccAvg = memo("allAccAvg", fetchAllSongAccAvg);
const cachedAllAccRank = memo("allAccRank", fetchAllSongAccRank);

type AvgPayload = {
	phi: Array<ScoreAvgSong | undefined>;
	b19_list: ScoreAvgSong[];
	com_rks: number;
};

export type AvgOutcome = {
	partial: boolean;
	missing?: boolean;
	empty?: boolean;
	stale?: boolean;
};

const COMPLETE: AvgOutcome = { partial: false };

const EMPTY: AvgOutcome = { partial: true, empty: true };

function anyAverage(payload: AvgPayload, map: AccAvgMap) {
	return rankModeRows(payload).some(
		(row) => lookupAccAvg(map, row.id, row.rank) != null,
	);
}

function outcome(missing: boolean, stale: boolean): AvgOutcome {
	if (!missing && !stale) return COMPLETE;
	return {
		partial: true,
		...(missing ? { missing } : {}),
		...(stale ? { stale } : {}),
	};
}

// A partial result without counts counts as missing
function rankGaps(res: RankRowsResult | undefined) {
	return {
		missing: Boolean(res?.partial) && (res?.missing ?? 1) > 0,
		stale: (res?.stale ?? 0) > 0,
	};
}

type AvgLookup = { apply: () => void } & AvgOutcome;

function rankModeRows(payload: AvgPayload) {
	return [...payload.phi, ...payload.b19_list].filter(
		(row): row is ScoreAvgSong => Boolean(row) && row?.rank !== "LEGACY",
	);
}

function rankQueries(rows: ScoreAvgSong[]): RankQuery[] {
	return rows.map((row) => ({ songId: row.id, rank: row.rank, acc: row.acc }));
}

type RankGet = (
	queries: RankQuery[],
	band?: RksBand,
) => RankRowsResult | Promise<RankRowsResult>;

async function rankBadges(
	payload: AvgPayload,
	option: B19AvgOption,
	get: RankGet,
): Promise<AvgLookup> {
	const rows = rankModeRows(payload);
	const scope = option.rankScope ?? "all";
	const range = rankBand(payload.com_rks);
	const queries = rankQueries(rows);
	// Never reject: a failed chunk still returns the rows that arrived
	const [all, near] = await Promise.all([
		scope === "band" ? undefined : get(queries),
		scope === "all" ? undefined : get(queries, range),
	]);
	const a = rankGaps(all);
	const b = rankGaps(near);
	return {
		apply: () =>
			applyRowRanks(
				rows,
				all?.rows,
				near && { ranks: near.rows, range, show: option.rankBandShow },
			),
		...outcome(a.missing || b.missing, a.stale || b.stale),
	};
}

// Writes nothing to rows, so a late answer can't touch a card being drawn
async function lookupAvg(
	avgType: string,
	payload: AvgPayload,
	option: B19AvgOption,
	fetchers: ScoreAvgFetchers,
	songIds: string[],
): Promise<AvgLookup> {
	if (avgType === "all") {
		const allAccAvg = fetchers.allAccAvg ?? cachedAllAccAvg;
		const band = rksAvgBand(payload.com_rks);
		const res = await allAccAvg({ songIds, ...band });
		if (!res) throw new Error("avg-getAllSongAccAvg failed");
		const fmt = { prefix: "Avg:" };
		// Check whether every matched B27 row beats the peer average without cloning rows;
		// if zero rows matched (empty map), don't waste a second up-band fetch.
		let matched = 0;
		let allHigher = true;
		const limit = Math.min(payload.b19_list.length, 27);
		for (let i = 0; i < limit; i++) {
			const x = payload.b19_list[i];
			if (!x || x.rank === "LEGACY") continue;
			const accAvg = lookupAccAvg(res, x.id, x.rank);
			if (accAvg == null) continue;
			matched++;
			if (x.acc < accAvg) {
				allHigher = false;
				break;
			}
		}
		let next: AccAvgMap | null = null;
		if (matched > 0 && allHigher) {
			next = await allAccAvg({ songIds, ...rksAvgBandUp(payload.com_rks) });
			if (!next) throw new Error("avg-getAllSongAccAvg-up failed");
		}
		const apply = () => {
			applyAccAvgMap(payload.b19_list, res, {
				low: "Lower",
				high: "Higher",
				stopAfter: 27,
				...fmt,
			});
			applyAccAvgMap(payload.phi, res, {
				low: "Lower",
				high: "Higher",
				...fmt,
			});
			if (!next) return;
			applyAccAvgMap(payload.b19_list, next, {
				low: "Hyper",
				high: "Finished",
				...fmt,
			});
			applyAccAvgMap(payload.phi, next, {
				low: "Hyper",
				high: "Finished",
				...fmt,
			});
		};
		return { apply, ...(anyAverage(payload, res) ? COMPLETE : EMPTY) };
	}
	if (avgType === "top") {
		const allAccRank = fetchers.allAccRank ?? cachedAllAccRank;
		const band: RksBand = rksAvgBand(payload.com_rks);
		const queries = payload.b19_list.map((row) => ({
			songId: apiSongId(row.id),
			rank: row.rank,
			acc: clampAcc(row.acc),
		}));
		const res = await allAccRank({
			queries,
			dimension: ["all", "b30"],
			...band,
		});
		if (!res) throw new Error("avg-getAllSongAccRank failed");
		const answered = queries.some(
			(_q, i) =>
				res.all?.[i]?.topPercent != null && res.b30?.[i]?.topPercent != null,
		);
		return {
			apply: () => applyAccRank(payload.b19_list, res, topKind(option.color)),
			...(answered || !queries.length ? COMPLETE : EMPTY),
		};
	}
	if (avgType === "rank") {
		const lookup = fetchers.rankRows ?? rankRows;
		const cache = { db: option.db, owner: option.owner };
		return rankBadges(payload, option, (queries, band) =>
			lookup(queries, band ? { ...cache, band } : cache),
		);
	}
	// A mode the webui doesn't know (the Discord bot may store others): no badges
	return { apply: () => undefined, ...COMPLETE };
}

export async function attachB19AccAvg(
	payload: AvgPayload,
	option: B19AvgOption = {},
	fetchers: ScoreAvgFetchers = {},
): Promise<AvgOutcome> {
	const avgType = option.avgType || "all";
	if (avgType === "none") return COMPLETE;
	const songIds = uniqueSongIds([payload.phi, payload.b19_list]);
	if (!songIds.length) return COMPLETE;
	try {
		const { apply, ...result } = await withChartTagBudget(
			lookupAvg(avgType, payload, option, fetchers, songIds),
			option.budgetMs ?? LB_ROW_BUDGET_MS,
			`avg-${avgType}`,
		);
		apply();
		return result;
	} catch (err) {
		logger.warn(`b30 avg skip: ${err instanceof Error ? err.message : err}`);
		if (avgType === "rank") {
			// Often every row is there, from ranks past their 6 h: then nothing is missing
			const { apply, ...result } = await rankBadges(
				payload,
				option,
				fetchers.peekRankRows ?? peekRankRows,
			);
			apply();
			return result;
		}
		return outcome(true, false);
	}
}
