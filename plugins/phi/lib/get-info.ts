import { join } from "node:path";
import { chapIllPath, songIllPath } from "../../../src/ill.ts";
import { logger } from "../../../src/logger.ts";
import { illDir } from "../../../src/paths.ts";
import { ALL_LEVEL, LEVEL } from "./const.ts";
import { bindBackground } from "./fcompute.ts";
import { readJson, readText, readTsv, readYaml } from "./files.ts";

type Chart = {
	id: string;
	rank: string;
	charter: string;
	difficulty: number;
	tap?: number;
	drag?: number;
	hold?: number;
	flick?: number;
	combo?: number;
	maxTime?: number;
};

export type SongInfo = {
	id: string;
	song: string;
	composer?: string;
	illustrator?: string;
	illustration?: string;
	chapter?: string;
	bpm?: string;
	length?: string;
	spinfo?: string;
	isOriginal?: boolean;
	can_t_be_letter?: boolean;
	can_t_be_guessill?: boolean;
	chart: Record<string, Chart>;
	sp_vis?: boolean;
};

type CsvRow = {
	id: string;
	song: string;
	composer: string;
	illustrator: string;
	EZ?: string;
	HD?: string;
	IN?: string;
	AT?: string;
	EZC?: string;
	HDC?: string;
	INC?: string;
	ATC?: string;
};

type Notes = Record<
	string,
	Partial<
		Record<
			(typeof LEVEL)[number],
			{ m: number; t: [number, number, number, number] }
		>
	>
>;

/** Catalog id form (`Song.Composer.0`); idempotent, unlike phi-plugin's helper */
export function withDotZero(id: string) {
	return id.endsWith(".0") ? id : `${id}.0`;
}

const UNSAFE_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** Chapter → aliases. A malformed or empty file must not take the song catalog down with it */
function readChapList(file: string): Record<string, string[]> {
	let raw: unknown;
	try {
		raw = readYaml<unknown>(file, {});
	} catch (err) {
		logger.warn(
			`chaplist skipped: ${err instanceof Error ? err.message : err}`,
		);
		return {};
	}
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
	const out: Record<string, string[]> = {};
	for (const [chap, aliases] of Object.entries(raw)) {
		if (UNSAFE_OBJECT_KEYS.has(chap) || !Array.isArray(aliases)) continue;
		out[chap] = aliases
			.filter((a) => a != null)
			.map((a) => String(a).trim())
			.filter(Boolean);
	}
	return out;
}

const AVATAR_FILE: Record<string, string> = {
	"Cipher : /2&//<|0": "Cipher1",
	"Oblivion: PHIN": "OblivionPHIN",
	"Drop It": "Drop it",
	RIPPER: "ripper",
};

class GetInfo {
	allLevel = ALL_LEVEL;
	tips: string[] = [];
	ori_info: Record<string, SongInfo> = {};
	sp_info: Record<string, SongInfo> = {};
	songsid: Record<string, string> = {};
	idssong: Record<string, string> = {};
	illlist: string[] = [];
	illSet = new Set<string>();
	idList: string[] = [];
	chapNick: Record<string, string[]> = {};
	chapList: Record<string, string[]> = {};
	MAX_DIFFICULTY = 0;
	avatarid: string[] = [];
	private avatarSet = new Set<string>();
	private totals: [number, number, number, number] | undefined;
	resources = "";
	originalIll = "";

	async init(resources: string) {
		const originalIll = illDir();
		const infoPath = join(resources, "info");

		const ori_info: Record<string, SongInfo> = {};
		const sp_info: Record<string, SongInfo> = {};
		const songsid: Record<string, string> = {};
		const idssong: Record<string, string> = {};
		const illlist: string[] = [];
		const illSet = new Set<string>();
		const idList: string[] = [];
		const chapNick: Record<string, string[]> = {};
		let maxDifficulty = 0;

		const avatarid = readText(join(infoPath, "avatar.txt"))
			.split("\n")
			.map((s) => s.trim())
			.filter(Boolean);
		const avatarSet = new Set(avatarid);
		const tips = readText(join(infoPath, "tips.txt"))
			.split("\n")
			.map((s) => s.trim())
			.filter(Boolean);

		const spJson = readJson<Record<string, Partial<SongInfo>>>(
			join(infoPath, "spinfo.json"),
			{},
		);
		for (const [raw, data] of Object.entries(spJson)) {
			if (UNSAFE_OBJECT_KEYS.has(raw)) continue;
			const id = withDotZero(raw);
			const song: SongInfo = {
				...data,
				id,
				sp_vis: true,
				song: data.song || raw,
				chart: data.chart || {},
			};
			sp_info[id] = song;
			idssong[raw] = id;
			if (song.song && !UNSAFE_OBJECT_KEYS.has(song.song))
				idssong[song.song] = id;
			if (song.illustration) {
				illlist.push(id);
				illSet.add(id);
			}
		}

		const notesInfo = readJson<Notes>(join(infoPath, "notesInfo.json"), {});
		const csvInfo = readTsv<CsvRow>(join(infoPath, "info.csv"));
		const jsonInfo = readJson<
			Record<string, Partial<SongInfo> & { chart?: Record<string, Chart> }>
		>(join(infoPath, "infolist.json"), {});

		for (const row of csvInfo) {
			const idWithout0 = row.id;
			if (!idWithout0 || UNSAFE_OBJECT_KEYS.has(idWithout0)) continue;
			const id = withDotZero(idWithout0);
			if (idWithout0 === "AnotherMe.DAAN") row.song = "Another Me (KALPA)";
			if (idWithout0 === "AnotherMe.NeutralMoon")
				row.song = "Another Me (Rising Sun Traxx)";
			songsid[id] = row.song;
			if (row.song && !UNSAFE_OBJECT_KEYS.has(row.song)) idssong[row.song] = id;
			const extra = Object.hasOwn(jsonInfo, idWithout0)
				? jsonInfo[idWithout0]
				: undefined;
			const rowNotes = Object.hasOwn(notesInfo, idWithout0)
				? notesInfo[idWithout0]
				: undefined;
			ori_info[id] = {
				...(extra || { chapter: "", bpm: "", length: "" }),
				id,
				song: row.song,
				composer: row.composer,
				illustrator: row.illustrator,
				chart: {},
			};
			for (const level of LEVEL) {
				if (!row[level]) continue;
				const notes = rowNotes?.[level];
				const combo = notes
					? notes.t[0] + notes.t[1] + notes.t[2] + notes.t[3]
					: undefined;
				const chart: Chart = {
					id,
					rank: level,
					charter: row[`${level}C` as keyof CsvRow] || "",
					difficulty: Number(row[level]),
					tap: notes?.t[0],
					drag: notes?.t[1],
					hold: notes?.t[2],
					flick: notes?.t[3],
					combo,
					maxTime: notes?.m,
				};
				ori_info[id]!.chart[level] = chart;
				maxDifficulty = Math.max(maxDifficulty, chart.difficulty);
			}
			if (extra?.chart) {
				ori_info[id]!.chart = {
					...ori_info[id]!.chart,
					...extra.chart,
				};
			}
			illlist.push(id);
			illSet.add(id);
			idList.push(id);
		}

		const chapList = readChapList(join(infoPath, "chaplist.yaml"));
		for (const [chap, aliases] of Object.entries(chapList)) {
			for (const alias of aliases) {
				if (UNSAFE_OBJECT_KEYS.has(alias)) continue;
				chapNick[alias] ||= [];
				chapNick[alias]!.push(chap);
			}
		}

		this.resources = resources;
		this.originalIll = originalIll;
		this.tips = tips;
		this.avatarid = avatarid;
		this.avatarSet = avatarSet;
		this.ori_info = ori_info;
		this.sp_info = sp_info;
		this.songsid = songsid;
		this.idssong = idssong;
		this.illlist = illlist;
		this.illSet = illSet;
		this.idList = idList;
		this.chapList = chapList;
		this.chapNick = chapNick;
		this.MAX_DIFFICULTY = maxDifficulty;
		this.totals = undefined;

		bindBackground((name) => this.getBackground(name) || "");
		logger.ok(
			`phi getInfo: ${this.idList.length} songs, max ${this.MAX_DIFFICULTY}`,
		);
	}

	/** Stored row without copying; callers must not mutate it */
	raw(id: string): SongInfo | undefined {
		const withZero = withDotZero(id);
		return (
			(Object.hasOwn(this.ori_info, id) ? this.ori_info[id] : undefined) ||
			(Object.hasOwn(this.sp_info, id) ? this.sp_info[id] : undefined) ||
			(Object.hasOwn(this.ori_info, withZero)
				? this.ori_info[withZero]
				: undefined) ||
			(Object.hasOwn(this.sp_info, withZero)
				? this.sp_info[withZero]
				: undefined)
		);
	}

	info(id: string, _original = false): SongInfo | undefined {
		const row = this.raw(id);
		if (!row) return;
		return {
			...row,
			illustration: this.getill(row.id),
			chart: { ...(row.chart || {}) },
		};
	}

	/** Charts per level with a real constant, for the stats table. Constant per catalog load */
	chartTotals(): [number, number, number, number] {
		if (this.totals) return this.totals;
		const tot: [number, number, number, number] = [0, 0, 0, 0];
		for (const info of Object.values(this.ori_info)) {
			if (!info.chart) continue;
			for (let i = 0; i < LEVEL.length; i++) {
				if (Number(info.chart[LEVEL[i]!]?.difficulty))
					tot[i] = (tot[i] ?? 0) + 1;
			}
		}
		this.totals = tot;
		return tot;
	}

	illLevels = new Map<string, Set<string>>();

	setIllLevels(levels: ReadonlyMap<string, readonly string[]>) {
		this.illLevels = new Map(
			[...levels].map(([id, list]) => [withDotZero(id), new Set(list)]),
		);
	}

	getill(
		id: string,
		kind: "common" | "blur" | "low" = "common",
		level?: string,
	): string {
		const key = withDotZero(id);
		const sp =
			!Object.hasOwn(this.ori_info, key) && Object.hasOwn(this.sp_info, key);
		const own =
			level && !sp && this.illLevels.get(key)?.has(level) ? level : undefined;
		return songIllPath(this.originalIll, id, kind, sp, own);
	}

	getChapIll(name: string) {
		return chapIllPath(this.originalIll, name);
	}

	/** avatar.txt id → `html/avatar/<name>.png`; unknown ids draw the game's default */
	idgetavatar(id: string) {
		if (
			this.avatarSet.size === this.avatarid.length
				? !this.avatarSet.has(id)
				: !this.avatarid.includes(id)
		)
			return "Introduction";
		return Object.hasOwn(AVATAR_FILE, id) ? AVATAR_FILE[id]! : id;
	}

	idgetsong(id: string) {
		return this.songsid && Object.hasOwn(this.songsid, id)
			? this.songsid[id]
			: undefined;
	}

	SongGetId(song: string) {
		return this.idssong && Object.hasOwn(this.idssong, song)
			? this.idssong[song]
			: undefined;
	}

	getBackground(saveBackground: string) {
		if (!saveBackground) return "";
		let name = saveBackground;
		switch (name) {
			case "Another Me ":
				name = "Another Me (KALPA)";
				break;
			case "Another Me":
				name = "Another Me (Rising Sun Traxx)";
				break;
			case "Re_Nascence (Psystyle Ver.) ":
				name = "Re_Nascence (Psystyle Ver.)";
				break;
			case "Energy Synergy Matrix":
				name = "ENERGY SYNERGY MATRIX";
				break;
			case "Le temps perdu-":
				name = "Le temps perdu";
				break;
			default:
				break;
		}
		const id = this.SongGetId(name);
		if (id) return this.getill(id);
		const key = withDotZero(name);
		if (Object.hasOwn(this.ori_info, key) || Object.hasOwn(this.sp_info, key)) {
			return this.getill(key);
		}
		return "";
	}
}

const g = globalThis as typeof globalThis & { __phiGetInfo?: GetInfo };
if (!g.__phiGetInfo) g.__phiGetInfo = new GetInfo();
export const getInfo = g.__phiGetInfo;
