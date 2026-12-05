import { logger } from "../../../src/logger.ts";
import { LEVEL_NUM } from "./const.ts";
import { crossGapText, crossTier } from "./cross-tier.ts";
import { fCompute } from "./fcompute.ts";
import { getInfo } from "./get-info.ts";
import { LevelRecordInfo } from "./level-record.ts";
import { isLevelKind } from "./manual-score.ts";
import type { SimBaseRecord } from "./simulation.ts";
import { roundUp, targetsFor } from "./targets.ts";

const UNSAFE_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

type Limit =
	| { type: "acc" | "score" | "rks"; value: number[] }
	| { type: "custom"; value: (record: LevelRecordInfo) => boolean };

function checkLimit(record: LevelRecordInfo, limit: Limit[]) {
	for (const l of limit) {
		switch (l.type) {
			case "acc":
				if (record.acc < l.value[0]! || record.acc > l.value[1]!) return false;
				break;
			case "score":
				if (record.score < l.value[0]! || record.score > l.value[1]!)
					return false;
				break;
			case "rks":
				if (record.rks < l.value[0]! || record.rks > l.value[1]!) return false;
				break;
			case "custom":
				if (!l.value(record)) return false;
				break;
		}
	}
	return true;
}

function checkIg(save: Save) {
	const rks = save.saveInfo?.summary?.rankingScore;
	const clg = save.saveInfo?.summary?.challengeModeRank;
	const cap = getInfo.MAX_DIFFICULTY;
	if (rks == null || !Number.isFinite(rks) || rks < 0) return true;
	if (cap > 0 && rks > cap) return true;
	if (!Number.isInteger(clg) || clg < 0 || clg >= 600) return true;
	if (clg % 100 > 3 * Math.floor(cap || 17)) return true;
	if (clg % 100 === 0 && clg !== 0) return true;
	if (Math.floor(clg / 100) === 0 && clg !== 0) return true;
	return false;
}

function pushKey(id: string, rank: string) {
	return `${rank}:${id}`;
}

function pushTargets(gameRecord: Record<string, (LevelRecordInfo | null)[]>) {
	const records: SimBaseRecord[] = [];
	for (const rows of Object.values(gameRecord)) {
		for (const row of rows.slice(0, 4)) {
			if (!row?.score || !isLevelKind(row.rank)) continue;
			if (!Number.isFinite(row.acc) || !(row.difficulty > 0)) continue;
			records.push([row.id, row.rank, row.acc, row.difficulty]);
		}
	}
	const set = targetsFor(records);
	const values = new Map<string, number | null>();
	for (const t of set.targets) {
		let value: number | null = null;
		if (t.viaAp) value = 100;
		else if (t.need != null) value = Math.min(100, roundUp(t.need, 4));
		values.set(pushKey(t.id, t.rank), value);
	}
	return { rks: set.rks, values };
}

function pushText(value: number | null | undefined) {
	return value == null ? "无法推分" : `${value.toFixed(4)}%`;
}

function pushType(value: number) {
	if (value < 98.5) return 0;
	if (value < 99) return 1;
	if (value < 99.5) return 2;
	if (value < 99.7) return 3;
	if (value < 99.85) return 4;
	return 5;
}

export type SaveInfo = {
	PlayerId: string;
	modifiedAt: { iso: Date };
	summary: {
		rankingScore: number;
		challengeModeRank: number;
		updatedAt: string | Date;
		saveVersion?: number;
		avatar?: string | number;
	};
	gameFile?: { url?: string };
};

export type SaveGameUser = {
	name: string;
	version: string | number;
	showPlayerId: boolean;
	selfIntro: string;
	avatar: string;
	background: string;
};

export type SaveGameProgress = {
	money: number[];
} & Record<string, unknown>;

export type SavePayload = {
	session: string;
	global?: boolean;
	apiId?: unknown;
	playerInfo?: unknown;
	saveInfo: SaveInfo;
	Recordver?: unknown;
	gameProgress?: Partial<SaveGameProgress>;
	gameuser?: Partial<SaveGameUser>;
	gameRecord?: Record<
		string,
		Array<
			{ fc?: boolean | number; score?: number; acc?: number } | null | undefined
		>
	>;
	unlocks?: unknown;
};

export class Save {
	session: string;
	global?: boolean;
	apiId?: unknown;
	playerInfo: unknown;
	saveInfo: SaveInfo;
	Recordver: unknown;
	gameProgress: SaveGameProgress;
	gameuser: SaveGameUser;
	gameRecord: Record<string, (LevelRecordInfo | null)[]> = {};
	sortedRecord?: LevelRecordInfo[];
	declare moneyUnread?: true;
	declare unlocks?: unknown;

	constructor(data: SavePayload, ignore = false) {
		this.session = data.session;
		this.global = data.global;
		this.apiId = data.apiId;
		this.playerInfo = data.playerInfo;
		this.saveInfo = data.saveInfo;
		if (this.saveInfo?.modifiedAt) {
			this.saveInfo.modifiedAt.iso = new Date(this.saveInfo.modifiedAt.iso);
		}
		this.Recordver = data.Recordver;
		if (data.unlocks !== undefined) this.unlocks = data.unlocks;
		this.gameProgress = data.gameProgress
			? { money: [0, 0, 0, 0, 0], ...data.gameProgress }
			: { money: [0, 0, 0, 0, 0] };
		if (!Array.isArray(data.gameProgress?.money)) this.moneyUnread = true;
		this.gameuser = {
			name: data.gameuser?.name || "",
			version: data.gameuser?.version || "",
			showPlayerId: data.gameuser?.showPlayerId || false,
			selfIntro: data.gameuser?.selfIntro || "",
			avatar: data.gameuser?.avatar || "",
			background: data.gameuser?.background || "",
		};
		if (checkIg(this)) {
			logger.error("save rejected: rks or challenge rank out of range");
			throw new Error(
				`您的存档rks异常，该 token 已禁用，如有异议请联系机器人管理员。`,
			);
		}
		if (!Object.keys(getInfo.ori_info).length) {
			logger.warn("save built before getInfo init");
		}
		const idList = Object.keys(data.gameRecord || {});
		for (const id of idList) {
			if (UNSAFE_OBJECT_KEYS.has(id)) continue;
			const rows = data.gameRecord?.[id];
			if (!Array.isArray(rows)) continue;
			this.gameRecord[id] = [];
			const maxLevel = Math.min(rows.length, 5);
			for (let level = 0; level < maxLevel; level++) {
				if (!(level in rows)) continue;
				const rec = rows[level];
				if (!rec) {
					this.gameRecord[id]![level] = null;
					continue;
				}
				if (!ignore) {
					const acc = rec.acc ?? 0;
					const score = rec.score ?? 0;
					if (!Number.isFinite(acc) || acc > 100 || acc < 0) {
						if (
							id === "Starduster.Quree.0" &&
							level === 0 &&
							Number.isFinite(acc) &&
							acc <= 102.57 &&
							acc >= 0
						) {
							this.gameRecord[id]![level] = null;
							continue;
						}
						throw new Error(
							`您的存档 acc 异常，该 token 已禁用，如有异议请联系机器人管理员。\n${id} ${level} ${rec.acc}`,
						);
					}
					if (!Number.isFinite(score) || score > 1_000_000 || score < 0) {
						throw new Error(
							`您的存档 score 异常，该 token 已禁用，如有异议请联系机器人管理员。\n${id} ${level} ${rec.score}`,
						);
					}
				}
				this.gameRecord[id]![level] = new LevelRecordInfo(rec, id, level);
			}
		}
	}

	getRecord() {
		if (this.sortedRecord) return this.sortedRecord;
		const sortedRecord: LevelRecordInfo[] = [];
		for (const id of Object.keys(this.gameRecord)) {
			this.gameRecord[id]!.forEach((recording, level) => {
				if (level === 4) return;
				if (!recording?.score) return;
				sortedRecord.push(recording);
			});
		}
		sortedRecord.sort((a, b) => b.rks - a.rks);
		this.sortedRecord = sortedRecord;
		return sortedRecord;
	}

	findAccRecord(acc: number) {
		const record: LevelRecordInfo[] = [];
		for (const id of Object.keys(this.gameRecord)) {
			for (const level of [0, 1, 2, 3]) {
				const tem = this.gameRecord[id]?.[level];
				if (!tem) continue;
				if (tem.acc >= acc) record.push(tem);
			}
		}
		record.sort((a, b) => b.rks - a.rks);
		return record;
	}

	getB19(num: number) {
		let sum_rks = 0;
		const philist = this.findAccRecord(100);
		philist.sort(
			(a, b) =>
				b.rks - a.rks ||
				(a.id < b.id ? -1 : a.id > b.id ? 1 : 0) ||
				LEVEL_NUM_SAFE(a.rank) - LEVEL_NUM_SAFE(b.rank),
		);
		const phi: (LevelRecordInfo | undefined)[] = [];
		for (let i = 0; i < 3; ++i) {
			if (!philist[i]) {
				phi[i] = undefined;
				continue;
			}
			const x = philist[i]!;
			if (x.rks) {
				const tem = { ...x } as LevelRecordInfo;
				phi[i] = tem;
				sum_rks += Number(tem.rks);
				tem.illustration = getInfo.getill(tem.id, "low", tem.rank);
				tem.suggest = "无法推分";
			}
		}
		const rkslist = this.getRecord();
		const push = pushTargets(this.gameRecord);
		const b19_list: LevelRecordInfo[] = [];
		for (let i = 0; i < num && i < rkslist.length; ++i) {
			const row = rkslist[i]!;
			if (i < 27) sum_rks += Number(row.rks);
			const value =
				row.acc < 100 ? push.values.get(pushKey(row.id, row.rank)) : undefined;
			const copy: LevelRecordInfo = {
				...row,
				num: i + 1,
				suggest: pushText(value),
				illustration: getInfo.getill(row.id, "low", row.rank),
			};
			if (value != null) copy.suggestType = pushType(value);
			else delete copy.suggestType;
			b19_list.push(copy);
		}
		const com_rks = sum_rks / 30;
		return { phi, b19_list, com_rks, pushRks: push.rks };
	}

	async getBestWithLimit(num: number, limit: Limit[], withPhi = true) {
		let sum_rks = 0;
		const philist = this.findAccRecord(100).filter((r) => checkLimit(r, limit));
		let phi: (LevelRecordInfo | undefined)[] | undefined;
		if (withPhi) {
			phi = philist.slice(0, 3);
			for (let i = 0; i < 3; ++i) {
				if (!phi[i]) {
					phi[i] = undefined;
					continue;
				}
				const x = phi[i]!;
				if (x.rks) {
					const tem = { ...x } as LevelRecordInfo;
					phi[i] = tem;
					sum_rks += Number(tem.rks);
					tem.illustration = getInfo.getill(tem.id, "low", tem.rank);
					tem.suggest = "无法推分";
				}
			}
		}
		// Never mutate cached this.sortedRecord in place
		const rkslist = this.getRecord().filter((r) => checkLimit(r, limit));
		const push = pushTargets(this.gameRecord);
		const b19_list: LevelRecordInfo[] = [];
		for (let i = 0; i < num && i < rkslist.length; ++i) {
			const x = rkslist[i]!;
			if (!x.rks) continue;
			if (i < (withPhi ? 27 : 30)) sum_rks += Number(x.rks);
			const copy: LevelRecordInfo = {
				...x,
				num: i + 1,
				suggest: pushText(
					x.acc < 100 ? push.values.get(pushKey(x.id, x.rank)) : undefined,
				),
				illustration: getInfo.getill(x.id, "low", x.rank),
			};
			delete copy.suggestType;
			b19_list.push(copy);
		}
		return { phi, b19_list, com_rks: sum_rks / 30, pushRks: push.rks };
	}

	getCrossTier(num: number) {
		const push = pushTargets(this.gameRecord);
		const picks = crossTier(this.getRecord(), push.rks);
		const b19_list = picks.slice(0, num).map(({ record, gap }, i) => {
			const value = push.values.get(pushKey(record.id, record.rank));
			const row: LevelRecordInfo = {
				...record,
				num: i + 1,
				suggest: pushText(value),
				illustration: getInfo.getill(record.id, "low", record.rank),
				cross: crossGapText(gap),
			};
			delete row.accAvg;
			delete row.accKind;
			if (value != null) row.suggestType = pushType(value);
			else delete row.suggestType;
			return row;
		});
		return { b19_list, total: picks.length, line: push.rks, pushRks: push.rks };
	}

	async getStats() {
		const tot = getInfo.chartTotals();
		const stats_ = {
			title: "",
			Rating: "",
			unlock: 0,
			tot: 0,
			cleared: 0,
			fc: 0,
			phi: 0,
			real_score: 0,
			tot_score: 0,
			highest: 0,
			lowest: Number.POSITIVE_INFINITY,
		};
		const stats = [{ ...stats_ }, { ...stats_ }, { ...stats_ }, { ...stats_ }];
		const Level = getInfo.allLevel;
		for (let i = 0; i < 4; i++) {
			stats[i]!.tot = tot[i]!;
			stats[i]!.title = Level[i]!;
		}
		for (const id of Object.keys(this.gameRecord)) {
			if (!Object.hasOwn(getInfo.ori_info, id)) continue;
			const info = getInfo.ori_info[id];
			if (!info?.chart) continue;
			const record = this.gameRecord[id]!;
			for (const lv of [0, 1, 2, 3]) {
				const chart = info.chart[Level[lv]!];
				if (!chart || !Number(chart.difficulty)) continue;
				if (record.length <= lv || record[lv] === undefined) continue;
				++stats[lv]!.unlock;
				if (record[lv] === null) continue;
				const rec = record[lv]!;
				if (rec.score >= 700000) ++stats[lv]!.cleared;
				if (rec.fc || rec.score === 1_000_000) ++stats[lv]!.fc;
				if (rec.score === 1_000_000) ++stats[lv]!.phi;
				stats[lv]!.real_score += rec.score;
				stats[lv]!.tot_score += 1_000_000;
				stats[lv]!.highest = Math.max(rec.rks, stats[lv]!.highest);
				stats[lv]!.lowest = Math.min(rec.rks, stats[lv]!.lowest);
			}
		}
		for (const lv of [0, 1, 2, 3]) {
			stats[lv]!.Rating = fCompute.rate(
				stats[lv]!.real_score,
				stats[lv]!.fc === stats[lv]!.unlock,
				stats[lv]!.tot_score,
			);
			if (!Number.isFinite(stats[lv]!.lowest)) stats[lv]!.lowest = 0;
		}
		return stats;
	}

	getScore(id: string, lv: string) {
		return Object.hasOwn(this.gameRecord, id)
			? this.gameRecord[id]?.[LEVEL_NUM_SAFE(lv)]
			: undefined;
	}
}

function LEVEL_NUM_SAFE(lv: string) {
	return LEVEL_NUM[lv as keyof typeof LEVEL_NUM] ?? 0;
}
