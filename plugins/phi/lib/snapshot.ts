import { hydrateIlls } from "../../../src/ill.ts";
import {
	type ProgressSnap,
	progressSnapHeight,
	SNAP_PROGRESS,
	SNAP_TARGETS,
	type SnapCell,
	type TargetsSnap,
	targetsSnapHeight,
} from "../../../src/render/snapshot.ts";
import { exists } from "../../../src/vfs.ts";
import { fill, type PhiLocale } from "./card-i18n.ts";
import { type ChartStatus, chartStatus } from "./chart-status.ts";
import { LEVEL, type LevelKind } from "./const.ts";
import { displayPlayerId } from "./player-display.ts";
import {
	cellKey,
	type GridCell,
	metricCount,
	progressGrid,
} from "./progress-grid.ts";
import type { PhiRuntime } from "./runtime.ts";
import type { Save } from "./save.ts";
import {
	roundUp,
	shownGoal,
	sortTargets,
	type TargetChart,
	targetsFor,
} from "./targets.ts";

const SITE_HOST = "phibot.dev";
const TARGETS_SHOWN = 10;
const ACCENT = "#4fc3f7";

const COPY: Record<
	PhiLocale,
	{
		progress: string;
		constant: string;
		total: string;
		legend: string;
		targets: string;
		goal: string;
		song: string;
		acc: string;
		target: string;
		none: string;
	}
> = {
	en: {
		progress: "Progress",
		constant: "Constant",
		total: "All",
		legend:
			"Each cell: charts cleared out of charts, with FC and AP counts. The bar shows the cleared share.",
		targets: "Next targets",
		goal: "next {goal}",
		song: "Song",
		acc: "Your accuracy",
		target: "Target",
		none: "No chart matches these filters.",
	},
	zh: {
		progress: "完成度",
		constant: "定数",
		total: "全部",
		legend: "每格：已通关 / 谱面数，以及 FC 和 AP 数量。色条表示通关比例。",
		targets: "推分目标",
		goal: "下一档 {goal}",
		song: "曲目",
		acc: "你的准确率",
		target: "目标",
		none: "没有符合筛选条件的谱面。",
	},
	ja: {
		progress: "進捗",
		constant: "定数",
		total: "全体",
		legend:
			"各セル：譜面数のうちのクリア数と、FC・AP の数。バーはクリアの割合を示します。",
		targets: "次の目標",
		goal: "次は {goal}",
		song: "曲",
		acc: "あなたの精度",
		target: "目標",
		none: "条件に一致する譜面がありません。",
	},
};

export type ProgressFilter = {
	levels?: readonly LevelKind[];
	min?: number;
	max?: number;
	ids?: ReadonlySet<string>;
	label?: string;
};

type Row = [id: string, rank: LevelKind, constant: number, status: ChartStatus];

function headOf(save: Save, locale: PhiLocale, title: string) {
	const rks = save.saveInfo.summary?.rankingScore;
	const tag = { en: "en", zh: "zh-CN", ja: "ja" }[locale];
	const day = new Date().toLocaleDateString(tag, {
		timeZone: "Asia/Shanghai",
		dateStyle: "medium",
	});
	return {
		brand: "PhiBot",
		host: SITE_HOST,
		title,
		player: displayPlayerId(save.saveInfo.PlayerId),
		meta: [typeof rks === "number" ? `RKS ${rks.toFixed(4)}` : "", day]
			.filter(Boolean)
			.join(" · "),
		accent: ACCENT,
		lang: tag,
	};
}

function snapCell(cell: GridCell<unknown> | undefined): SnapCell | null {
	return cell
		? {
				clear: metricCount(cell, "clear"),
				fc: metricCount(cell, "fc"),
				ap: metricCount(cell, "ap"),
				total: cell.rows.length,
			}
		: null;
}

function catalogCharts(rt: PhiRuntime) {
	const out: { id: string; rank: LevelKind; c: number; song: string }[] = [];
	for (const info of Object.values(rt.getInfo.ori_info)) {
		for (const rank of LEVEL) {
			const c = Number(info.chart?.[rank]?.difficulty);
			if (c > 0) out.push({ id: info.id, rank, c, song: info.song });
		}
	}
	return out;
}

export function progressSnap(
	rt: PhiRuntime,
	save: Save,
	locale: PhiLocale,
	filter: ProgressFilter = {},
): { id: string; data: ProgressSnap; height: number } {
	const t = COPY[locale];
	const rows: Row[] = [];
	for (const chart of catalogCharts(rt)) {
		if (filter.levels && !filter.levels.includes(chart.rank)) continue;
		if (filter.min != null && chart.c < filter.min - 1e-9) continue;
		if (filter.max != null && chart.c > filter.max + 1e-9) continue;
		if (filter.ids && !filter.ids.has(chart.id)) continue;
		const rec = save.gameRecord[chart.id]?.[LEVEL.indexOf(chart.rank)];
		rows.push([chart.id, chart.rank, chart.c, chartStatus(rec)]);
	}
	const levels = LEVEL.filter((rank) => rows.some((r) => r[1] === rank));
	const grid = progressGrid(rows);
	const data: ProgressSnap = {
		...headOf(
			save,
			locale,
			filter.label ? `${t.progress} · ${filter.label}` : t.progress,
		),
		levels: [...levels],
		rows: grid.buckets.map((b) => ({
			bucket: String(b),
			cells: levels.map((rank) => snapCell(grid.cells.get(cellKey(rank, b)))),
		})),
		totals: levels.map((rank) => snapCell(grid.totals.get(rank))),
		labels: {
			constant: t.constant,
			total: t.total,
			fc: "FC",
			ap: "AP",
			legend: t.legend,
		},
	};
	return { id: SNAP_PROGRESS, data, height: progressSnapHeight(data) };
}

export async function targetsSnap(
	rt: PhiRuntime,
	save: Save,
	locale: PhiLocale,
): Promise<{ id: string; data: TargetsSnap; height: number }> {
	const t = COPY[locale];
	const charts = catalogCharts(rt);
	const names = new Map(charts.map((c) => [c.id, c.song] as const));
	const records = save
		.getRecord()
		.filter(
			(r) =>
				(LEVEL as readonly string[]).includes(r.rank) &&
				Number.isFinite(r.acc) &&
				r.difficulty > 0,
		)
		.map(
			(r) =>
				[r.id, r.rank as LevelKind, r.acc, r.difficulty, r.score] as [
					string,
					LevelKind,
					number,
					number,
					number,
				],
		);
	const catalog: TargetChart[] = charts.map((c) => ({
		id: c.id,
		rank: c.rank,
		difficulty: c.c,
	}));
	const set = targetsFor(records, catalog);
	const top = sortTargets(
		set.targets
			.filter(
				(r): r is typeof r & { need: number } =>
					r.need != null && r.acc != null,
			)
			.map((r) => ({
				...r,
				need: roundUp(r.need, 4),
				apGain: Number(r.apGain.toFixed(4)),
			})),
		"gap",
	).slice(0, TARGETS_SHOWN);
	const paths = top.map((x) => rt.getInfo.getill(x.id, "low") || "");
	const local = await hydrateIlls(paths.filter(Boolean)).catch(
		() => new Map<string, string>(),
	);
	const jacketOf = (p: string) => {
		const file = p ? (local.get(p) ?? p) : "";
		return file && exists(file) ? file : undefined;
	};
	const data: TargetsSnap = {
		...headOf(
			save,
			locale,
			`${t.targets} · ${fill(t.goal, { goal: shownGoal(set.goal) })}`,
		),
		rows: top.map((x, i) => {
			const jacket = jacketOf(paths[i] ?? "");
			return {
				title: names.get(x.id) ?? x.id.replace(/\.0$/, ""),
				rank: x.rank,
				c: x.difficulty.toFixed(1),
				acc: x.acc != null ? `${x.acc.toFixed(2)}%` : "—",
				need: x.viaAp ? "AP" : `${roundUp(x.need, 2).toFixed(2)}%`,
				...(jacket ? { jacket } : {}),
			};
		}),
		labels: {
			song: t.song,
			constant: t.constant,
			acc: t.acc,
			target: t.target,
			empty: t.none,
		},
	};
	return { id: SNAP_TARGETS, data, height: targetsSnapHeight(data) };
}
