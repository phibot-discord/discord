import { createCipheriv, createDecipheriv } from "node:crypto";
import JSZip from "jszip";
import { logger } from "../../../src/logger.ts";
import { cloudSyncBase, cloudSyncUrl } from "./cloud-sync.ts";
import { readGameKey } from "./game-key.ts";
import { fetchSaveFile } from "./save-host.ts";
import { bodyCode, tapFetch, tapRegion } from "./tapapi.ts";
import {
	compactUnlocks,
	type SaveUnlocks,
	UNLOCKS_VERSION,
	type UnlocksError,
} from "./unlocks.ts";

const KEY = Buffer.from(
	"6Jaa0qVAJZuXkZCLiOa/Ax5tIZVu+taKUN1V1nqwkks=",
	"base64",
);
const IV = Buffer.from("Kk/wisgNYwcAV8WVGMgyUw==", "base64");
const SAVE_MAX_BYTES = 8 * 1024 * 1024;
const UNSAFE_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_GAME_RECORDS = 4_000;
const MAX_ZIP_ENTRIES = 64;

function decrypt(data: Buffer) {
	const decipher = createDecipheriv("aes-256-cbc", KEY, IV);
	return Buffer.concat([decipher.update(data), decipher.final()]);
}

export function encryptSaveEntry(data: Buffer) {
	const cipher = createCipheriv("aes-256-cbc", KEY, IV);
	return Buffer.concat([cipher.update(data), cipher.final()]);
}

export function decryptSaveEntry(data: Buffer) {
	return decrypt(data);
}

class SaveFormatError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "SaveFormatError";
	}
}

class BlockReader {
	data: Buffer;
	position: number;

	constructor(data: Buffer, position = 0) {
		this.data = data;
		this.position = position;
	}

	remaining() {
		return this.data.length - this.position;
	}

	need(bytes: number) {
		if (this.remaining() < bytes)
			throw new SaveFormatError(`cut at byte ${this.position}`);
	}

	getByte() {
		this.need(1);
		return this.data[this.position++]!;
	}

	getShort() {
		this.need(2);
		const pos = this.position;
		this.position += 2;
		return this.data.readUInt16LE(pos);
	}

	getInt() {
		this.need(4);
		const pos = this.position;
		this.position += 4;
		return this.data.readInt32LE(pos);
	}

	getFloat() {
		this.need(4);
		const pos = this.position;
		this.position += 4;
		return this.data.readFloatLE(pos);
	}

	getVarInt() {
		const low = this.getByte();
		if (low < 0x80) return low;
		const high = this.getByte();
		if (high > 0x7f)
			throw new SaveFormatError(
				`number longer than two bytes at byte ${this.position - 2}`,
			);
		return (low & 0x7f) | (high << 7);
	}

	getString() {
		const length = this.getVarInt();
		this.need(length);
		const start = this.position;
		this.position += length;
		return this.data.toString("utf-8", start, this.position);
	}
}

function readKnownFields(block: string, read: () => void) {
	try {
		read();
	} catch (err) {
		if (!(err instanceof SaveFormatError)) throw err;
		logger.warn(`save ${block} read stopped: ${err.message}`);
	}
}

function getBit(data: number, index: number) {
	return Boolean(data & (1 << index));
}

export class Summary {
	updatedAt: string;
	saveVersion = 0;
	challengeModeRank = 0;
	rankingScore = 0;
	gameVersion = 0;
	avatar: string | number = 0;
	cleared: number[] = [];
	fullCombo: number[] = [];
	phi: number[] = [];

	constructor(summary: string) {
		const now = Date().toString().split(" ");
		this.updatedAt = `${now[3]} ${now[1]}.${now[2]} ${now[4]}`;
		const reader = new BlockReader(Buffer.from(summary, "base64"));
		readKnownFields("summary", () => {
			this.saveVersion = reader.getByte();
			this.challengeModeRank = reader.getShort();
			this.rankingScore = reader.getFloat();
			this.gameVersion = reader.getVarInt();
			this.avatar = reader.getString();
			for (let level = 0; level < 4; level++) {
				this.cleared[level] = reader.getShort();
				this.fullCombo[level] = reader.getShort();
				this.phi[level] = reader.getShort();
			}
		});
	}
}

class LevelRecord {
	fc = false;
	score = 0;
	acc = 0;
}

class GameRecord {
	static version = 1;
	data: BlockReader;
	Record: Record<string, (LevelRecord | undefined)[]> = {};
	songsnum = 0;

	constructor(data: Buffer) {
		this.data = new BlockReader(data);
	}

	async init() {
		if (!this.data.remaining()) return;
		this.songsnum = this.data.getVarInt();
		let seen = 0;
		while (this.data.remaining() > 0) {
			if (++seen > MAX_GAME_RECORDS)
				throw new SaveFormatError("too many songs in save");
			const key = this.data.getString();
			const size = this.data.getVarInt();
			const start = this.data.position;
			if (size > this.data.remaining())
				throw new SaveFormatError(
					`song length past the block at byte ${start}`,
				);
			const length = this.data.getByte();
			const fc = this.data.getByte();
			const song: (LevelRecord | undefined)[] = [];
			for (let level = 0; level < 5; level++) {
				if (getBit(length, level)) {
					song[level] = new LevelRecord();
					song[level]!.score = this.data.getInt();
					song[level]!.acc = this.data.getFloat();
					song[level]!.fc =
						song[level]!.score === 1_000_000 && song[level]!.acc === 100
							? true
							: getBit(fc, level);
				}
			}
			if (this.data.position !== start + size)
				throw new SaveFormatError(
					`song length does not match its levels at byte ${start}`,
				);
			if (!UNSAFE_OBJECT_KEYS.has(key)) this.Record[key] = song;
		}
	}
}

class GameUser {
	name = "user";
	version = 1;
	declare showPlayerId?: boolean;
	declare selfIntro?: string;
	declare avatar?: string;
	declare background?: string;

	constructor(data: Buffer) {
		const reader = new BlockReader(data);
		readKnownFields("user", () => {
			this.showPlayerId = getBit(reader.getByte(), 0);
			this.selfIntro = reader.getString();
			this.avatar = reader.getString();
			this.background = reader.getString();
		});
	}
}

class GameProgress {
	declare isFirstRun?: boolean;
	declare legacyChapterFinished?: boolean;
	declare alreadyShowCollectionTip?: boolean;
	declare alreadyShowAutoUnlockINTip?: boolean;
	declare completed?: string;
	declare songUpdateInfo?: number;
	declare challengeModeRank?: number;
	declare money?: number[];
	declare unlockFlagOfSpasmodic?: number;
	declare unlockFlagOfIgallta?: number;
	declare unlockFlagOfRrharil?: number;
	declare flagOfSongRecordKey?: number;
	declare randomVersionUnlocked?: number;
	declare chapter8UnlockBegin?: boolean;
	declare chapter8UnlockSecondPhase?: boolean;
	declare chapter8Passed?: boolean;
	declare chapter8SongUnlocked?: number;

	constructor(data: Buffer) {
		const reader = new BlockReader(data);
		readKnownFields("gameProgress", () => {
			const tem = reader.getByte();
			this.isFirstRun = getBit(tem, 0);
			this.legacyChapterFinished = getBit(tem, 1);
			this.alreadyShowCollectionTip = getBit(tem, 2);
			this.alreadyShowAutoUnlockINTip = getBit(tem, 3);
			this.completed = reader.getString();
			this.songUpdateInfo = reader.getVarInt();
			this.challengeModeRank = reader.getShort();
			this.money = [
				reader.getVarInt(),
				reader.getVarInt(),
				reader.getVarInt(),
				reader.getVarInt(),
				reader.getVarInt(),
			];
			this.unlockFlagOfSpasmodic = reader.getByte();
			this.unlockFlagOfIgallta = reader.getByte();
			this.unlockFlagOfRrharil = reader.getByte();
			this.flagOfSongRecordKey = reader.getByte();
			this.randomVersionUnlocked = reader.getByte();
			const flags = reader.getByte();
			this.chapter8UnlockBegin = getBit(flags, 0);
			this.chapter8UnlockSecondPhase = getBit(flags, 1);
			this.chapter8Passed = getBit(flags, 2);
			this.chapter8SongUnlocked = reader.getByte();
		});
	}
}

class GameSettings {
	declare chordSupport?: boolean;
	declare fcAPIndicator?: boolean;
	declare enableHitSound?: boolean;
	declare lowResolutionMode?: boolean;
	declare deviceName?: string;
	declare bright?: number;
	declare musicVolume?: number;
	declare effectVolume?: number;
	declare hitSoundVolume?: number;
	declare soundOffset?: number;
	declare noteScale?: number;

	constructor(data: Buffer) {
		const reader = new BlockReader(data);
		readKnownFields("settings", () => {
			const tem = reader.getByte();
			this.chordSupport = getBit(tem, 0);
			this.fcAPIndicator = getBit(tem, 1);
			this.enableHitSound = getBit(tem, 2);
			this.lowResolutionMode = getBit(tem, 3);
			this.deviceName = reader.getString();
			this.bright = reader.getFloat();
			this.musicVolume = reader.getFloat();
			this.effectVolume = reader.getFloat();
			this.hitSoundVolume = reader.getFloat();
			this.soundOffset = reader.getFloat();
			this.noteScale = reader.getFloat();
		});
	}
}

const BLOCK_VERSIONS = { gameProgress: 6, user: 1, settings: 1 };

type SaveMember = { ver: number | undefined; body: Buffer };

function openBlock(body: Buffer) {
	try {
		return decrypt(body);
	} catch {
		throw new SaveFormatError("decryption failed");
	}
}

async function readRecords(member: SaveMember) {
	try {
		if (member.ver === undefined) throw new SaveFormatError("empty member");
		if (member.ver !== GameRecord.version) {
			logger.warn(`save gameRecord version ${member.ver} refused`);
			throw new Error("版本号已更新");
		}
		const record = new GameRecord(openBlock(member.body));
		await record.init();
		return record.Record;
	} catch (err) {
		if (!(err instanceof SaveFormatError)) throw err;
		logger.warn(`save gameRecord refused: ${err.message}`);
		throw new Error("存档成绩数据无法读取");
	}
}

function readTolerant<T>(
	block: keyof typeof BLOCK_VERSIONS,
	member: SaveMember,
	read: (plain: Buffer) => T,
): T | undefined {
	const known = BLOCK_VERSIONS[block];
	if (member.ver !== undefined && member.ver > known)
		logger.warn(
			`save ${block} version ${member.ver} is newer than ${known}, reading the known fields`,
		);
	try {
		return read(openBlock(member.body));
	} catch (err) {
		if (!(err instanceof SaveFormatError)) throw err;
		logger.warn(`save ${block} not read: ${err.message}`);
		return undefined;
	}
}

const GAME_KEY_VERSIONS: readonly number[] = [3];

export function readUnlocks(member: Buffer | undefined): SaveUnlocks {
	const unread = (error: UnlocksError, why: string): SaveUnlocks => {
		logger.warn(`save gameKey not read: ${why}`);
		return { v: UNLOCKS_VERSION, error };
	};
	if (!member?.length) return unread("missing", "empty member");
	const ver = member[0] ?? 0;
	if (!GAME_KEY_VERSIONS.includes(ver))
		return unread("version", `version ${ver}`);
	try {
		return compactUnlocks(readGameKey(openBlock(member.subarray(1))));
	} catch (err) {
		return unread("format", err instanceof Error ? err.message : String(err));
	}
}

const SAVE_ENTRY_MAX_BYTES = 4 * 1024 * 1024;
const SAVE_TOTAL_MAX_BYTES = 16 * 1024 * 1024;

async function readZipEntryCapped(
	file: JSZip.JSZipObject,
	name: string,
	budget?: { remaining: number },
): Promise<Buffer> {
	const limit = Math.min(
		SAVE_ENTRY_MAX_BYTES,
		budget ? Math.max(0, budget.remaining) : SAVE_ENTRY_MAX_BYTES,
	);
	const meta = (file as unknown as { _data?: { uncompressedSize?: number } })
		._data;
	if (
		typeof meta?.uncompressedSize === "number" &&
		meta.uncompressedSize > limit
	) {
		throw new Error(`存档条目过大: ${name}`);
	}
	const chunks: Uint8Array[] = [];
	let total = 0;
	await new Promise<void>((resolve, reject) => {
		const stream = file.nodeStream("nodebuffer");
		let aborted = false;
		stream.on("data", (chunk: Uint8Array) => {
			if (aborted) return;
			total += chunk.byteLength;
			if (total > limit) {
				aborted = true;
				chunks.length = 0;
				stream.removeAllListeners();
				stream.pause();
				(stream as unknown as { destroy?: () => void }).destroy?.();
				reject(new Error(`存档条目过大: ${name}`));
				return;
			}
			chunks.push(chunk);
		});
		stream.on("end", () => {
			if (!aborted) resolve();
		});
		stream.on("error", (err) => {
			if (!aborted) reject(err);
		});
	});
	if (budget) budget.remaining -= total;
	return Buffer.concat(chunks, total);
}

async function readResponseCapped(res: Response, maxBytes: number) {
	if (Number(res.headers.get("content-length")) > maxBytes) {
		await res.body?.cancel().catch(() => undefined);
		throw new Error("存档文件过大");
	}
	if (!res.body) {
		const ab = await res.arrayBuffer();
		if (!ab.byteLength) throw new Error("存档文件为空");
		if (ab.byteLength > maxBytes) throw new Error("存档文件过大");
		return Buffer.from(ab);
	}
	const reader = res.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > maxBytes) {
			await reader.cancel().catch(() => undefined);
			throw new Error("存档文件过大");
		}
		chunks.push(value);
	}
	if (!total) throw new Error("存档文件为空");
	return Buffer.concat(chunks, total);
}

async function unlocksIn(
	zip: JSZip,
	budget?: { remaining: number },
): Promise<SaveUnlocks> {
	const file = zip.file("gameKey");
	if (!file) {
		logger.info("save has no gameKey member");
		return { v: UNLOCKS_VERSION, error: "missing" };
	}
	const member = await readZipEntryCapped(file, "gameKey", budget).catch(
		() => undefined,
	);
	return member ? readUnlocks(member) : { v: UNLOCKS_VERSION, error: "format" };
}

type TapRegion = {
	baseUrl: string;
	headers: Record<string, string>;
};

export function cloudRegion(isGlobal: boolean, session?: string): TapRegion {
	const r = tapRegion(isGlobal);
	return {
		baseUrl: cloudSyncBase(session) ?? r.lcBase,
		headers: {
			"X-LC-Id": r.clientId,
			"X-LC-Key": r.appKey,
			"User-Agent": "LeanCloud-CSharp-SDK/1.0.3",
			Accept: "application/json",
		},
	};
}

type CloudUserInfo = {
	objectId: string;
	nickname?: string;
};

type RawCloudSave = {
	gameFile?: { url: string };
	summary: string;
	modifiedAt: { iso: string | Date };
	createdAt: string | Date;
	updatedAt: string | Date;
	PlayerId?: string;
};

type ParsedCloudSave = {
	gameFile: { url: string };
	summary: Summary;
	modifiedAt: { iso: Date };
	createdAt: Date;
	updatedAt: Date;
	PlayerId?: string;
};

export class PhigrosCloudError extends Error {
	readonly status: number;
	readonly code?: number;

	constructor(message: string, status: number, code?: number) {
		super(message);
		this.name = "PhigrosCloudError";
		this.status = status;
		this.code = code;
	}
}

export function isPhigrosCloudError(err: unknown): err is PhigrosCloudError {
	return err instanceof Error && err.name === "PhigrosCloudError";
}

const acceptedErrors = new WeakSet<object>();

export function markSessionAccepted<T>(err: T): T {
	if (typeof err === "object" && err !== null) acceptedErrors.add(err);
	return err;
}

export function isSessionAcceptedError(err: unknown): boolean {
	return typeof err === "object" && err !== null && acceptedErrors.has(err);
}

async function jsonGet<T>(
	url: string,
	headers: Record<string, string>,
): Promise<T> {
	const res = await tapFetch(url, { headers });
	if (!res.ok) {
		const text = await res.text().catch(() => "");
		throw new PhigrosCloudError(
			`Phigros cloud ${res.status} ${res.statusText}`,
			res.status,
			bodyCode(text),
		);
	}
	return res.json() as Promise<T>;
}

class SaveManager {
	baseUrl: string;
	headers: Record<string, string>;
	userInfo: string;
	save: string;

	constructor(isGlobal: boolean, session?: string) {
		const r = cloudRegion(isGlobal, session);
		this.baseUrl = r.baseUrl;
		this.headers = r.headers;
		this.userInfo = `${this.baseUrl}/users/me`;
		this.save = `${this.baseUrl}/gamesaves/`;
	}

	getPlayerInfo(session: string) {
		return jsonGet<CloudUserInfo>(this.userInfo, {
			...this.headers,
			"X-LC-Session": session,
		});
	}

	async saveArray(session: string, objectId: string) {
		const where = encodeURIComponent(
			JSON.stringify({
				user: { __type: "Pointer", className: "_User", objectId },
			}),
		);
		const data = await jsonGet<{ results?: RawCloudSave[] }>(
			cloudSyncUrl(
				`${this.save}?skip=0&limit=100&where=${where}&include=cover,gameFile`,
			),
			{
				...this.headers,
				"X-LC-Session": session,
			},
		);
		return data.results ?? [];
	}

	async saveCheck(session: string) {
		const userInfo = await this.getPlayerInfo(session);
		const accepted =
			typeof userInfo?.objectId === "string" && userInfo.objectId !== "";
		try {
			const array = await this.saveArray(session, userInfo.objectId);
			const results: ParsedCloudSave[] = [];
			for (const item of array) {
				if (!item?.gameFile) continue;
				results.push({
					gameFile: item.gameFile,
					summary: new Summary(item.summary),
					modifiedAt: { iso: new Date(item.modifiedAt.iso) },
					createdAt: new Date(item.createdAt),
					updatedAt: new Date(item.updatedAt),
					PlayerId: userInfo.nickname,
				});
			}
			if (!results.length)
				throw new Error("TK 对应存档列表为空，请检查是否同步存档QAQ！");
			results.sort(
				(a, b) => b.modifiedAt.iso.getTime() - a.modifiedAt.iso.getTime(),
			);
			return { saveInfo: results[0], playerInfo: userInfo };
		} catch (err) {
			throw accepted ? markSessionAccepted(err) : err;
		}
	}
}

export class PhigrosUser {
	session: string;
	global: boolean;
	saveInfo: ParsedCloudSave | undefined;
	playerInfo: CloudUserInfo | undefined;
	gameRecord: GameRecord["Record"] = {};
	gameProgress: GameProgress | undefined;
	gameuser: GameUser | undefined;
	gamesettings: GameSettings | undefined;
	unlocks: SaveUnlocks | undefined;
	Recordver = 1;

	constructor(session: string, global = false) {
		if (!/^[a-z0-9A-Z]{25}$/.test(session))
			throw new Error("SessionToken格式错误");
		this.session = session;
		this.global = global;
	}

	async getSaveInfo() {
		if (!this.session) throw new Error("SessionToken未设置");
		const saveManager = new SaveManager(this.global, this.session);
		const { saveInfo, playerInfo } = await saveManager.saveCheck(this.session);
		if (!saveInfo) throw new Error("未找到存档QAQ！");
		this.saveInfo = saveInfo;
		this.playerInfo = playerInfo;
		return saveInfo;
	}

	async buildRecord() {
		if (!this.saveInfo) await this.getSaveInfo();
		const saveInfo = this.saveInfo;
		if (!saveInfo?.gameFile?.url) throw new Error("未找到存档QAQ！");
		let saveUrl: URL;
		try {
			saveUrl = new URL(saveInfo.gameFile.url);
		} catch (err) {
			logger.error("save url failed", err);
			throw err instanceof Error ? err : new Error(String(err));
		}
		if (saveInfo.summary.saveVersion === 1)
			throw new Error("存档版本过低，请更新Phigros！");
		const save = await fetchSaveFile(saveUrl, this.global);
		if (!save.ok) throw new Error(`下载存档失败 ${save.status}`);
		const body = await readResponseCapped(save, SAVE_MAX_BYTES);
		let savezip: JSZip;
		try {
			savezip = await JSZip.loadAsync(body);
		} catch (err) {
			throw new Error(`解压zip文件失败！ ${err}`);
		}
		if (Object.keys(savezip.files).length > MAX_ZIP_ENTRIES)
			throw new Error("存档条目过多");
		this.Recordver = 1;

		const budget = { remaining: SAVE_TOTAL_MAX_BYTES };
		const entry = async (name: string): Promise<SaveMember> => {
			const file = savezip.file(name);
			if (!file) throw new Error(`存档缺少 ${name}`);
			const buf = await readZipEntryCapped(file, name, budget);
			return { ver: buf[0], body: buf.subarray(1) };
		};
		for (const name of ["gameProgress", "user", "settings", "gameRecord"]) {
			if (!savezip.file(name)) throw new Error(`存档缺少 ${name}`);
		}
		let gameRecord: GameRecord["Record"];
		try {
			gameRecord = await readRecords(await entry("gameRecord"));
		} catch (err) {
			this.gameRecord = {};
			throw err;
		}
		const gameProgress = readTolerant(
			"gameProgress",
			await entry("gameProgress"),
			(plain) => new GameProgress(plain),
		);
		const gameuser = readTolerant(
			"user",
			await entry("user"),
			(plain) => new GameUser(plain),
		);
		const gamesettings = readTolerant(
			"settings",
			await entry("settings"),
			(plain) => new GameSettings(plain),
		);
		this.unlocks = await unlocksIn(savezip, budget);
		this.gameProgress = gameProgress;
		this.gameuser = gameuser;
		this.gamesettings = gamesettings;
		this.gameRecord = gameRecord;
		return false;
	}
}
