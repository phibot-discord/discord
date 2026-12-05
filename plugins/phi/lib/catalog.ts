import { join } from "node:path";
import { loadedCatalogRevision } from "../../../src/song-info.ts";
import { readYaml } from "./files.ts";
import { getInfo, type SongInfo, withDotZero } from "./get-info.ts";
import { JARO_PUNCT, jaroWinkler } from "./jaro.ts";

function foldSearch(s: string): string {
	return s.replace(JARO_PUNCT, "").toLowerCase();
}

export type Song = SongInfo & {
	composer: string;
	illustrator: string;
	illustration: string;
};

/**
 * Song search / alias index for slash commands, plus the card-facing view the
 * WebUI shares (`randomIll`, `ill`, `tips`). Reuses `getInfo` instead of
 * re-parsing info.csv / infolist.json / notesInfo.json on every load.
 */
export class Catalog {
	songs = new Map<string, Song>();
	songsid = new Map<string, string>();
	idssong = new Map<string, string>();
	songnick = new Map<string, string[]>();
	readonly resources: string;
	readonly fallbackIll: string;
	private extraNicks: Record<string, string[]> = {};

	constructor(resources: string) {
		this.resources = resources;
		this.fallbackIll = join(resources, "html/otherimg/phigros.png");
	}

	get tips(): string[] {
		return getInfo.tips;
	}

	get size(): number {
		return getInfo.idList.length;
	}

	load() {
		this.songs = new Map();
		this.songsid = new Map();
		this.idssong = new Map();
		this.songnick = new Map();

		for (const row of Object.values(getInfo.ori_info)) {
			const song: Song = {
				...row,
				composer: row.composer ?? "",
				illustrator: row.illustrator ?? "",
				illustration: this.getill(row.id),
			};
			this.songs.set(row.id, song);
			this.songsid.set(row.id, song.song);
			this.idssong.set(song.song, row.id);
		}
		for (const row of Object.values(getInfo.sp_info)) {
			const song: Song = {
				...row,
				composer: row.composer ?? "",
				illustrator: row.illustrator ?? "",
				illustration: this.getill(row.id),
				sp_vis: true,
			};
			this.songs.set(row.id, song);
			this.songsid.set(row.id, song.song);
			this.idssong.set(song.song, row.id);
			this.idssong.set(row.id.replace(/\.0$/, ""), row.id);
		}

		const nick = readYaml<Record<string, string[]>>(
			join(this.resources, "info", "nicklist.yaml"),
			{},
		);
		for (const [rawId, aliases] of Object.entries(nick)) {
			const id = withDotZero(rawId);
			for (const alias of aliases || []) {
				const a = String(alias).trim();
				if (a) this.addNick(a, id);
			}
		}
		this.applyNickMap(this.extraNicks);
		return this;
	}

	info(id: string): Song | undefined {
		const song = this.songs.get(id) || this.songs.get(withDotZero(id));
		if (!song) return;
		return {
			...song,
			illustration: this.getill(song.id),
			chart: { ...song.chart },
		};
	}

	getill(id: string, kind: "common" | "blur" | "low" = "common"): string {
		return getInfo.getill(id, kind);
	}

	randomIll(kind: "common" | "blur" | "low" = "common"): string {
		const list = getInfo.illlist;
		if (!list.length) return this.fallbackIll;
		const id = list[Math.floor(Math.random() * list.length)]!;
		return getInfo.getill(id, kind);
	}

	ill(
		id: string,
		kind: "common" | "blur" | "low" = "common",
	): string | undefined {
		const key = knownBackground(id);
		if (!key) return;
		return getInfo.getill(key, kind);
	}

	fuzzy(mic: string, distance = 0.85): string[] {
		const q = foldSearch(mic).slice(0, 128);
		if (!q) return [];
		const scored: { id: string; dis: number }[] = [];
		for (const [alias, ids] of this.songnick) {
			const dis = jaroWinkler(q, foldSearch(alias));
			if (dis >= distance) for (const id of ids) scored.push({ id, dis });
		}
		for (const song of this.songs.values()) {
			let dis = jaroWinkler(q, foldSearch(song.id));
			if (dis >= distance) scored.push({ id: song.id, dis });
			dis = jaroWinkler(q, foldSearch(song.song));
			if (dis >= distance) scored.push({ id: song.id, dis });
		}
		scored.sort((a, b) => b.dis - a.dis);
		const seen = new Set<string>();
		const all: string[] = [];
		const best = scored[0]?.dis ?? 0;
		for (const row of scored) {
			if (seen.has(row.id)) continue;
			if (best === 1 && row.dis < 1) break;
			seen.add(row.id);
			all.push(row.id);
		}
		return all;
	}

	suggest(q: string, n = 25): string[] {
		if (!q) return [...this.songs.values()].slice(0, n).map((s) => s.song);
		return this.fuzzy(q, 0.7)
			.slice(0, n)
			.map((id) => this.info(id)?.song || id);
	}

	/** Aliases from KV (`phi:nicklist`); kept across `load()` so a catalog refresh does not drop them. */
	loadExtraNicks(nicks: Record<string, string[]>) {
		for (const [alias, ids] of Object.entries(nicks)) {
			const list = this.extraNicks[alias] || [];
			for (const id of ids) if (!list.includes(id)) list.push(id);
			this.extraNicks[alias] = list;
		}
		this.applyNickMap(nicks);
	}

	private applyNickMap(nicks: Record<string, string[]>) {
		for (const [alias, ids] of Object.entries(nicks)) {
			for (const id of ids) this.addNick(alias, id);
		}
	}

	addNick(alias: string, id: string) {
		const a = alias.trim();
		if (!a) return;
		const list = this.songnick.get(a) || [];
		if (!list.includes(id)) list.push(id);
		this.songnick.set(a, list);
	}

	delNick(alias: string) {
		this.songnick.delete(alias.trim());
	}

	dumpNicks(): Record<string, string[]> {
		const out: Record<string, string[]> = {};
		for (const [k, v] of this.songnick) out[k] = v;
		return out;
	}
}

/** Canonical illustration id, or "" when the choice is missing or unknown */
export function knownBackground(id: string | undefined): string {
	const raw = id?.trim() ?? "";
	if (!raw) return "";
	const key = raw.endsWith(".0") ? raw : `${raw}.0`;
	const has = (k: string) =>
		getInfo.illSet.size === getInfo.illlist.length
			? getInfo.illSet.has(k)
			: getInfo.illlist.includes(k);
	if (has(key)) return key;
	if (has(raw)) return raw;
	return "";
}

export type BackgroundOption = { id: string; song: string };

let optionsMemo:
	| { rev: string; list: string[]; options: BackgroundOption[] }
	| undefined;

/** Illustrations with song names for the background picker, built once per catalog revision (shared: don't mutate) */
export function backgroundOptions(): BackgroundOption[] {
	const rev = loadedCatalogRevision();
	const list = getInfo.illlist;
	if (optionsMemo && optionsMemo.rev === rev && optionsMemo.list === list) {
		return optionsMemo.options;
	}
	const options = buildBackgroundOptions(list);
	optionsMemo = { rev, list, options };
	return options;
}

function buildBackgroundOptions(list: string[]): BackgroundOption[] {
	const seen = new Set<string>();
	const out: BackgroundOption[] = [];
	for (const id of list) {
		if (seen.has(id)) continue;
		seen.add(id);
		out.push({
			id,
			song: getInfo.ori_info[id]?.song || getInfo.sp_info[id]?.song || id,
		});
	}
	out.sort(
		(a, b) =>
			a.song.localeCompare(b.song, undefined, { sensitivity: "base" }) ||
			a.id.localeCompare(b.id),
	);
	return out;
}

/** Saved jacket, or a random one when none is chosen or the id is gone */
export function chosenIll(
	catalog: Pick<Catalog, "randomIll"> & Partial<Pick<Catalog, "ill">>,
	id: string | undefined,
	kind: "common" | "blur" | "low",
): string {
	if (id) {
		const picked = catalog.ill?.(id, kind);
		if (picked) return picked;
	}
	return catalog.randomIll(kind);
}
