import { ALL_LEVEL } from "./const.ts";
import { fCompute } from "./fcompute.ts";
import type { LevelRecordInfo } from "./level-record.ts";
import type { Save } from "./save.ts";

const UNSAFE_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

type ScoreDetail = [string | number, number, string | Date, boolean];
type Dated<T> = { date: Date; value: T };
type DatedRaw<T> = { date: string | Date; value: T };
type SaveHistoryRaw = {
	scoreHistory?: Record<string, Partial<Record<string, ScoreDetail[]>>>;
	data?: DatedRaw<number[]>[];
	rks?: DatedRaw<number>[];
	challengeModeRank?: DatedRaw<number>[];
	version?: number;
};

function createHistory(
	acc: number,
	score: number,
	date: Date,
	fc: boolean,
): ScoreDetail {
	return [acc.toFixed(4), score, date.toISOString(), fc];
}

export function openHistory(data: ScoreDetail) {
	return {
		acc: Number(data[0]),
		score: Number(data[1]),
		date: new Date(data[2]),
		fc: Boolean(data[3]),
	};
}

function checkValue(a: unknown, b: unknown): boolean {
	if (!Array.isArray(a)) return Object.is(a, b);
	if (!Array.isArray(b) || a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) {
		if (!Object.is(a[i], b[i])) return false;
	}
	return true;
}

/**
 * Compresses consecutive equal-value runs (keeping run start and end) without
 * collapsing V/A peaks like [A, B, A], and maps into percentage [x1, y1, x2, y2] segments.
 */
export function buildPolyline(points: readonly { t: number; value: number }[]) {
	const kept: { t: number; value: number }[] = [];
	let minVal = Number.POSITIVE_INFINITY;
	let maxVal = Number.NEGATIVE_INFINITY;
	const dateSpan: [number, number] = [points[0]!.t, points[0]!.t];
	for (let i = 0; i < points.length; i++) {
		const p = points[i]!;
		const n = kept.length;
		if (
			n >= 2 &&
			p.value === kept[n - 1]!.value &&
			p.value === kept[n - 2]!.value
		) {
			kept[n - 1]!.t = p.t;
		} else {
			kept.push({ t: p.t, value: p.value });
			if (p.value < minVal) minVal = p.value;
			if (p.value > maxVal) maxVal = p.value;
		}
		dateSpan[1] = p.t;
	}
	const range: [number, number] = [minVal, maxVal];
	const segs: [number, number, number, number][] = [];
	for (let i = 0; i < kept.length - 1; i++) {
		const a = kept[i]!;
		const b = kept[i + 1]!;
		if (a.t === b.t && a.value === b.value) continue;
		segs.push([
			fCompute.range(a.t, dateSpan),
			fCompute.range(a.value, range),
			fCompute.range(b.t, dateSpan),
			fCompute.range(b.value, range),
		]);
	}
	if (!segs.length) segs.push([0, 50, 100, 50]);
	return { segs, range, dateSpan };
}

export class SaveHistory {
	version: number;
	scoreHistory: Record<string, Partial<Record<string, ScoreDetail[]>>>;
	data: Dated<number[]>[];
	rks: Dated<number>[];
	challengeModeRank: Dated<number>[];

	constructor(raw: SaveHistoryRaw | null | undefined) {
		const data = raw || {};
		const cleanHistory: Record<
			string,
			Partial<Record<string, ScoreDetail[]>>
		> = {};
		const ids = Object.keys(data.scoreHistory || {});
		for (const id of ids) {
			if (UNSAFE_OBJECT_KEYS.has(id)) continue;
			const record = data.scoreHistory?.[id];
			if (!record || typeof record !== "object") continue;
			const cleanLevels: Partial<Record<string, ScoreDetail[]>> = {};
			for (const level of ALL_LEVEL) {
				if (!Object.hasOwn(record, level)) continue;
				const list = record[level];
				if (!Array.isArray(list)) continue;
				for (const item of list) item[2] = new Date(item[2]);
				list.sort(
					(a, b) => (a[2] as Date).getTime() - (b[2] as Date).getTime() || 0,
				);
				cleanLevels[level] = list;
			}
			cleanHistory[id] = cleanLevels;
		}
		this.scoreHistory = cleanHistory;
		this.data = (data.data || []).map((item) => ({
			date: new Date(item.date),
			value: item.value,
		}));
		this.rks = (data.rks || []).map((item) => ({
			date: new Date(item.date),
			value: item.value,
		}));
		this.challengeModeRank = (data.challengeModeRank || []).map((item) => ({
			date: new Date(item.date),
			value: item.value,
		}));
		this.version = data.version ?? 0;
		if (!this.version || this.version < 2) {
			if (this.scoreHistory) {
				for (const i in this.scoreHistory) {
					if (!i.includes(".0")) this.scoreHistory = {};
					break;
				}
			}
			this.version = 2;
		}
		if (this.version < 3) {
			this.challengeModeRank = [];
			this.version = 3;
		}
	}

	update(save: Save) {
		const ids = Object.keys(save.gameRecord || {});
		for (const id of ids) {
			if (UNSAFE_OBJECT_KEYS.has(id)) continue;
			const rows = save.gameRecord[id];
			if (!Array.isArray(rows)) continue;
			this.scoreHistory[id] ||= {};
			const maxLevel = Math.min(rows.length, ALL_LEVEL.length);
			for (let lv = 0; lv < maxLevel; lv++) {
				if (!(lv in rows)) continue;
				const level = ALL_LEVEL[lv]!;
				let now = rows[lv] as (LevelRecordInfo & { date?: Date }) | null;
				if (!now) continue;
				now.date = save.saveInfo.modifiedAt.iso;
				if (!this.scoreHistory[id]![level]?.length) {
					this.scoreHistory[id]![level] = [
						createHistory(
							now.acc,
							now.score,
							save.saveInfo.modifiedAt.iso,
							now.fc,
						),
					];
					continue;
				}
				const nowAcc4 = Number(now.acc.toFixed(4));
				const nowTime = (now.date ?? save.saveInfo.modifiedAt.iso).getTime();
				for (
					let idx = this.scoreHistory[id]![level]!.length - 1;
					idx >= 0;
					--idx
				) {
					const old = openHistory(this.scoreHistory[id]![level]![idx]!);
					if (
						old.score === now.score &&
						old.acc === nowAcc4 &&
						old.fc === now.fc
					) {
						now = null;
						break;
					}
					if (old.date.getTime() < nowTime) {
						this.scoreHistory[id]![level]!.splice(
							idx + 1,
							0,
							createHistory(
								now.acc,
								now.score,
								save.saveInfo.modifiedAt.iso,
								now.fc,
							),
						);
						now = null;
						break;
					}
				}
				if (now) {
					this.scoreHistory[id]![level]!.unshift(
						createHistory(
							now.acc,
							now.score,
							save.saveInfo.modifiedAt.iso,
							now.fc,
						),
					);
				}
				let j = 1;
				while (j < this.scoreHistory[id]![level]!.length) {
					const last = openHistory(this.scoreHistory[id]![level]![j - 1]!);
					const cur = openHistory(this.scoreHistory[id]![level]![j]!);
					if (
						last.score === cur.score &&
						last.acc === cur.acc &&
						last.fc === cur.fc
					)
						this.scoreHistory[id]![level]!.splice(j, 1);
					else ++j;
				}
			}
		}
		const iso = save.saveInfo.modifiedAt.iso;
		const rksVal = save.saveInfo.summary.rankingScore;
		for (let i = this.rks.length - 1; i >= 0; i--) {
			if (iso > new Date(this.rks[i]!.date)) {
				if (!this.rks[i + 1]) {
					if (
						this.rks[i]!.value === rksVal &&
						i >= 1 &&
						this.rks[i - 1]!.value === rksVal
					) {
						this.rks[i]!.date = iso;
					} else {
						this.rks.splice(i + 1, 0, { date: iso, value: rksVal });
					}
				} else if (
					this.rks[i]!.value !== rksVal ||
					this.rks[i + 1]?.value !== rksVal
				) {
					this.rks.splice(i + 1, 0, { date: iso, value: rksVal });
				}
				break;
			}
		}
		if (!this.rks.length) this.rks.push({ date: iso, value: rksVal });
		if (!save.moneyUnread) {
			const moneyVal = save.gameProgress.money;
			for (let i = this.data.length - 1; i >= 0; i--) {
				if (iso > new Date(this.data[i]!.date)) {
					if (!this.data[i + 1]) {
						if (
							checkValue(this.data[i]!.value, moneyVal) &&
							i >= 1 &&
							checkValue(this.data[i - 1]!.value, moneyVal)
						) {
							this.data[i]!.date = iso;
						} else {
							this.data.splice(i + 1, 0, { date: iso, value: moneyVal });
						}
					} else if (
						!checkValue(this.data[i]!.value, moneyVal) ||
						!checkValue(this.data[i + 1]?.value, moneyVal)
					) {
						this.data.splice(i + 1, 0, { date: iso, value: moneyVal });
					}
					break;
				}
			}
			if (!this.data.length) this.data.push({ date: iso, value: moneyVal });
		}
		const clg = save.saveInfo.summary.challengeModeRank;
		for (let i = this.challengeModeRank.length - 1; i >= 0; i--) {
			if (iso > new Date(this.challengeModeRank[i]!.date)) {
				if (
					clg !== this.challengeModeRank[i]!.value &&
					this.challengeModeRank[i + 1]?.value !== clg
				) {
					this.challengeModeRank.splice(i + 1, 0, { date: iso, value: clg });
				}
				break;
			}
		}
		if (!this.challengeModeRank.length)
			this.challengeModeRank.push({ date: iso, value: clg });
	}

	getDataLine() {
		const user_data_data = this.data;
		if (!user_data_data.length) {
			return {
				data_history: [] as number[][],
				data_range: [0, 0],
				data_date: [] as number[],
			};
		}
		const points: { t: number; value: number }[] = [];
		for (const item of user_data_data) {
			const value = item.value;
			const totValue =
				(((value[4]! * 1024 + value[3]!) * 1024 + value[2]!) * 1024 +
					value[1]!) *
					1024 +
				value[0]!;
			item.date = item.date instanceof Date ? item.date : new Date(item.date);
			const t = item.date.getTime();
			if (Number.isFinite(t)) points.push({ t, value: totValue });
		}
		if (!points.length) {
			return {
				data_history: [] as number[][],
				data_range: [0, 0],
				data_date: [] as number[],
			};
		}
		const { segs, range, dateSpan } = buildPolyline(points);
		return { data_history: segs, data_range: range, data_date: dateSpan };
	}
}
