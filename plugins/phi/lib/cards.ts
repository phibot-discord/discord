import { join } from "node:path";
import { prefetchIlls } from "../../../src/ill.ts";
import { logger } from "../../../src/logger.ts";
import type { Kv } from "../../../src/sdk/index.ts";
import {
	buildRksHistogram,
	getB30AnalysisRecords,
	slotsStddev,
	type TagAnalysis,
} from "./b30-analysis.ts";
import {
	cardCopy,
	fill,
	localizeChartTagLabels,
	localizeSuggestFields,
	type PhiLocale,
	resolvePhiLocale,
	tagAnalysisMeta,
	tagPoolNote,
} from "./card-i18n.ts";
import { type Catalog, chosenIll } from "./catalog.ts";
import { loadTagVotes } from "./chart-tag-votes.ts";
import { tagRadarHtml } from "./charts.ts";
import { type CardMissing, watchExternal } from "./external.ts";
import {
	accRksLines,
	challengeOf,
	loadHisb30Snaps,
	loadSaveHistory,
	rksLineFor,
} from "./history.ts";
import { LB_ROW_BUDGET_MS } from "./leaderboard.ts";
import {
	b30AvgKindOf,
	getNotes,
	rankBandShowOf,
	rankScopeOf,
	tagAnalysisEnabled,
	type UserNotes,
} from "./notes.ts";
import type { PhiRuntime } from "./runtime.ts";
import type { Save } from "./save.ts";
import { getToken, moneyText } from "./saves.ts";
import { type AvgOutcome, attachB19AccAvg } from "./score-avg.ts";
import {
	historyProfileDetail,
	profileRecordsOf,
	type ScoreHistoryRows,
	tagProfile,
} from "./tag-profile.ts";
import { headerRks } from "./targets.ts";

function htmlImage(rt: PhiRuntime, rel: string) {
	return join(rt.getInfo.resources, "html", rel);
}

function iconImages(
	rt: PhiRuntime,
	save: Save,
	rows: Array<{ Rating?: string } | undefined>,
) {
	const out = [
		htmlImage(rt, `avatar/${rt.getInfo.idgetavatar(save.gameuser.avatar)}.png`),
		htmlImage(rt, `otherimg/${challengeOf(save).ChallengeMode}.png`),
		htmlImage(rt, "otherimg/data.png"),
	];
	for (const rating of new Set(rows.map((r) => r?.Rating).filter(Boolean))) {
		out.push(htmlImage(rt, `otherimg/${rating}.png`));
	}
	return out;
}

/** With notes.peerWait a slow phib19 lookup may use whatever is left until `peerDeadline`, otherwise `floorMs` */
export function lookupBudgetMs(
	notes: UserNotes,
	peerDeadline: number | undefined,
	floorMs: number,
): number {
	return notes.peerWait === true && peerDeadline != null
		? Math.max(floorMs, peerDeadline - Date.now())
		: floorMs;
}

async function b30AnalysisFor(
	records: ReturnType<typeof getB30AnalysisRecords>,
	withPhi: boolean,
	notes: UserNotes,
	nnum: number,
	locale: PhiLocale,
	save: Save,
	pastScores: () => Promise<ScoreHistoryRows | undefined>,
	constantOf: (id: string, level: string) => number | undefined,
) {
	if (notes.showB30Analysis === false || nnum !== 33) return null;
	const t = cardCopy(locale);
	const histogram = buildRksHistogram(records, undefined, {
		excludePhi: notes.stddevExcludeP3 === true,
	});
	const showTags = tagAnalysisEnabled(notes);
	let tagAnalysis: TagAnalysis | null = null;
	let tagLookupFailed = false;
	if (showTags && records.length) {
		try {
			const votes = await loadTagVotes();
			if (!votes) throw new Error("chart-tag votes not loaded");
			let analysis = tagProfile(profileRecordsOf(save.gameRecord), votes);
			if (analysis.basis === "aps") {
				const history = await pastScores().catch(() => undefined);
				const past = history
					? historyProfileDetail(history, constantOf, votes)
					: undefined;
				if (past) analysis = past.analysis;
			}
			tagAnalysis = localizeChartTagLabels(analysis, locale);
		} catch (err) {
			tagAnalysis = null;
			tagLookupFailed = true;
			logger.warn(
				`tag profile failed: ${err instanceof Error ? `${err.name} ${err.message}` : err}`,
			);
		}
	}
	return {
		histogram,
		histogramPhiSlots: withPhi,
		tagAnalysis,
		tagMeta: tagAnalysisMeta(tagAnalysis, t),
		tagPoolNote: tagPoolNote(tagAnalysis, t),
		tagMessage: tagLookupFailed ? t.tagUnavailable : t.tagInsufficient,
		radarHtml: tagAnalysis?.radar.categories.length
			? await tagRadarHtml(tagAnalysis.radar)
			: "",
		showTags,
		histogramWide: !showTags,
		tagLookupFailed,
	};
}

/** attachB19AccAvg may report `{ partial: true }` when its lookup timed out */
export function isPartialResult(value: unknown): boolean {
	return (
		value != null &&
		typeof value === "object" &&
		(value as { partial?: unknown }).partial === true
	);
}

export async function b19Card(
	rt: PhiRuntime,
	save: Save,
	db: Kv,
	userId: string,
	catalog: Catalog,
	extra: {
		nnum?: number;
		spInfo?: string[];
		mode?: "b30" | "x30" | "fc30" | "ct30" | "p30";
		accMin?: number;
		locale?: PhiLocale | string;
		showTagAnalysis?: boolean;
		stddevExcludeP3?: boolean;
		notes?: UserNotes;
		peerDeadline?: number;
		onExternalWait?: (waiting: boolean) => void;
	} = {},
) {
	const external = watchExternal(extra.onExternalWait);
	const notes = { ...(extra.notes ?? (await getNotes(db, userId))) };
	if (extra.showTagAnalysis != null) {
		notes.showTagAnalysis = extra.showTagAnalysis;
	}
	if (extra.stddevExcludeP3 != null) {
		notes.stddevExcludeP3 = extra.stddevExcludeP3;
	}
	const locale = resolvePhiLocale(extra.locale, notes.locale);
	const t = cardCopy(locale);
	const nnum = extra.nnum ?? 33;
	let save_b19: { phi?: unknown[]; b19_list?: unknown[]; pushRks: number };
	let avgJob: Promise<unknown> | undefined;
	const chips = [...(extra.spInfo || [])];
	let modeLabel = "";
	if (extra.accMin != null) {
		save_b19 = await save.getBestWithLimit(nnum, [
			{ type: "acc", value: [extra.accMin, 100] },
		]);
		chips.push(fill(t.accLimited, { n: extra.accMin }));
	} else if (extra.mode === "p30") {
		save_b19 = await save.getBestWithLimit(nnum, [
			{ type: "acc", value: [100, 100] },
		]);
		chips.push(t.apMode);
	} else if (extra.mode === "fc30") {
		save_b19 = await save.getBestWithLimit(
			nnum,
			[
				{
					type: "custom",
					value: (record: { fc?: boolean; score?: number }) =>
						record.fc === true && record.score !== 1e6,
				},
			],
			false,
		);
		modeLabel = t.fcMode;
	} else if (extra.mode === "x30") {
		save_b19 = await save.getBestWithLimit(
			nnum,
			[
				{
					type: "custom",
					value: (record: { score: number; id: string; rank: string }) =>
						rt.fCompute.comJust1Good(
							record.score,
							rt.getInfo.ori_info[record.id]?.chart?.[record.rank]?.combo ||
								1e9,
						),
				},
			],
			false,
		);
		modeLabel = t.x30Mode;
	} else if (extra.mode === "ct30") {
		const ct = save.getCrossTier(nnum);
		save_b19 = ct;
		modeLabel = t.ctMode;
		if (ct.total > 0) chips.push(fill(t.ctCount, { n: ct.total }));
	} else {
		const b19 = await save.getB19(undefined, nnum, { avgType: "none" });
		save_b19 = b19;
		if (notes.allowApiUsage !== false) {
			avgJob = external.track(
				attachB19AccAvg(b19, {
					avgType: b30AvgKindOf(notes),
					color: notes.b30AvgColor,
					db,
					owner: userId,
					rankScope: rankScopeOf(notes),
					rankBandShow: rankBandShowOf(notes),
					budgetMs: lookupBudgetMs(notes, extra.peerDeadline, LB_ROW_BUDGET_MS),
				}),
			);
		}
	}
	const background = chosenIll(catalog, notes.cardBackground, "blur");
	const rows = [...(save_b19.phi || []), ...(save_b19.b19_list || [])] as Array<
		{ illustration?: string; Rating?: string } | undefined
	>;
	prefetchIlls([
		...rows.map((row) => row?.illustration),
		background,
		...iconImages(rt, save, rows),
	]);
	// P1–P3 + B1–B27 of the displayed list: the histogram and the header ± SD share them
	const slots = getB30AnalysisRecords(save_b19);
	const crossList = extra.mode === "ct30";
	const [b30Analysis, avgResult] = await Promise.all([
		crossList
			? null
			: b30AnalysisFor(
					slots,
					Array.isArray(save_b19.phi),
					notes,
					nnum,
					locale,
					save,
					async () =>
						!save.session || save.session.startsWith("manual:")
							? undefined
							: (await loadSaveHistory(rt, db, save.session)).scoreHistory,
					(id, level) =>
						Number(rt.getInfo.ori_info[id]?.chart?.[level]?.difficulty) ||
						undefined,
				),
		avgJob,
	]);
	localizeSuggestFields(
		save_b19.phi as Array<{ suggest?: string }> | undefined,
		t,
	);
	localizeSuggestFields(
		save_b19.b19_list as Array<{ suggest?: string }> | undefined,
		t,
	);
	const avg = avgResult as AvgOutcome | undefined;
	const missing: CardMissing[] = [
		...(avg?.missing ? (["peers"] as const) : []),
		...(avg?.stale ? (["stale"] as const) : []),
		...(avg?.empty ? (["empty"] as const) : []),
		...(b30Analysis?.tagLookupFailed === true ? (["tags"] as const) : []),
	];
	const stats = await save.getStats();
	const shownRks = headerRks(
		Number(save.saveInfo.summary.rankingScore),
		save_b19.pushRks,
	);
	const gameuser = {
		avatar: rt.getInfo.idgetavatar(save.gameuser.avatar),
		...challengeOf(save),
		rks: shownRks,
		data: moneyText(save.gameProgress?.money),
		PlayerId: rt.fCompute.convertRichText(save.saveInfo.PlayerId),
	};
	return {
		phi: save_b19.phi,
		b19_list: save_b19.b19_list,
		Date: rt.fCompute.formatDate(save.saveInfo.summary.updatedAt),
		background,
		theme: notes.theme || "default",
		gameuser,
		stats,
		spInfo: modeLabel ? [modeLabel, ...chips] : chips,
		chips,
		locale,
		rksStddev: crossList
			? 0
			: slotsStddev(slots, {
					excludePhi: notes.stddevExcludeP3 === true,
				}),
		b30Analysis,
		renderPartial: missing.length > 0,
		missing,
		externalMs: external.ms(),
	};
}

export async function infoCard(
	rt: PhiRuntime,
	save: Save,
	db: Kv,
	userId: string,
	catalog: Catalog,
	extra: {
		locale?: PhiLocale | string;
		notes?: UserNotes;
		token?: string;
	} = {},
) {
	const notes = extra.notes ?? (await getNotes(db, userId));
	const locale = resolvePhiLocale(extra.locale, notes.locale);
	const stats = await save.getStats();
	let backgroundurl = "";
	try {
		backgroundurl = await rt.fCompute.getBackground(save.gameuser.background);
	} catch {
		/* optional */
	}
	if (!backgroundurl || /^(https?:|data:)/i.test(backgroundurl)) {
		backgroundurl =
			chosenIll(catalog, notes.cardBackground, "low") ||
			catalog.fallbackIll ||
			"";
	}
	const background = chosenIll(catalog, notes.cardBackground, "blur");
	prefetchIlls([backgroundurl, background, ...iconImages(rt, save, [])]);
	const gameuser = {
		avatar: rt.getInfo.idgetavatar(save.gameuser.avatar),
		...challengeOf(save),
		rks: Number(save.saveInfo.summary.rankingScore) || 0,
		data: moneyText(save.gameProgress?.money),
		selfIntro: rt.fCompute.convertRichText(save.gameuser.selfIntro),
		backgroundurl,
		PlayerId: rt.fCompute.convertRichText(save.saveInfo.PlayerId),
	};
	let acc: ReturnType<typeof accRksLines> = {
		acc_rks_data: [],
		acc_rks_range: [0, 1],
		acc_rks_AccRange: [],
	};
	try {
		acc = accRksLines(save);
	} catch {
		/* chart stays empty */
	}
	let rks_history: number[][] = [];
	let data_history: number[][] = [];
	let rks_range: number[] = [0, 1];
	let data_range: Array<number | string> = [0, 1];
	let data_date: [string, string] = ["", ""];
	let rks_date: [string, string] = ["", ""];
	try {
		const tokenP = Promise.resolve(extra.token ?? getToken(rt, userId));
		const [token, snaps, history] = await Promise.all([
			tokenP,
			loadHisb30Snaps(db, userId),
			tokenP.then((t) => loadSaveHistory(rt, db, t ?? "")),
		]);
		const line = await rksLineFor(rt, history, snaps);
		rks_history = line.rks_history;
		rks_range = line.rks_range;
		rks_date = line.rks_date;
		if (token) {
			const dataLine = history.getDataLine();
			data_history = (dataLine.data_history || []) as number[][];
			data_range = dataLine.data_range || [0, 1];
			data_date = [
				dataLine.data_date?.[0]
					? rt.fCompute.formatDate(dataLine.data_date[0])
					: "",
				dataLine.data_date?.[1]
					? rt.fCompute.formatDate(dataLine.data_date[1])
					: "",
			];
		}
	} catch {
		/* charts stay empty */
	}
	return {
		gameuser,
		userstats: stats,
		rks_history,
		data_history,
		rks_range,
		data_range,
		data_date,
		rks_date,
		acc_rks_data: acc.acc_rks_data,
		acc_rks_range: acc.acc_rks_range,
		acc_rks_AccRange: acc.acc_rks_AccRange,
		background,
		theme: notes.theme || "default",
		locale,
	};
}
