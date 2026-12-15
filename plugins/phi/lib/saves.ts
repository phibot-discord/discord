import { runInBackground } from "../../../src/background.ts";
import { logger, withDiscordUid } from "../../../src/logger.ts";
import type { Kv } from "../../../src/sdk/index.ts";
import { ensureSongInfo } from "../../../src/song-info.ts";
import { kvKey } from "./const.ts";
import { evictOldest } from "./lru.ts";
import { isPhigrosCloudError, isSessionAcceptedError } from "./phigros.ts";
import type { PhiRuntime } from "./runtime.ts";
import type { Save, SavePayload } from "./save.ts";
import {
	isTapApiError,
	isTapApiFailure,
	isTapRateLimited,
	tapCnProxyUrl,
} from "./tapapi.ts";
import { parseUnlocks } from "./unlocks.ts";

const SAVE = (token: string) => kvKey("save", token);
/**
 * Session token → the Discord user that bound it last. The WebUI (account-link.ts)
 * opens that user on a TapTap sign-in; the bot writes it on every bind and update
 */
const TOKEN_USER = (token: string) => kvKey("tokenUser", token);
const HISB30 = (userId: string) => kvKey("hisb30", userId);

// Raw JSON, never a parsed Save: getB19 mutates rows
const blobMem = new Map<
	string,
	{ rev?: string; raw: string; at: number; kvAt: number }
>();
const BLOB_MEM_MAX = 64;
const SAVE_MEMO_MS = 10_000;
// A refresh trusts `rev` this long without reading KV: another instance may have deleted the blob
const SAVE_REV_TRUST_MS = 10 * 60_000;

// userId → bound token, so a page view and the card request after it share one read
const tokenMem = new Map<string, { token: string; at: number }>();
const TOKEN_MEM_MAX = 1_000;
// Bumped by forgetBound so a token read already in flight can't put the old token back
let tokenGen = 0;

// Bumped when an unbind deletes the blob, so a refresh or read in flight won't write or memo it back
const saveDrops = new Map<string, number>();
const dropSeq = new Map<string, number>();
const SAVE_DROPS_MAX = 1_000;

function saveDropGen(token: string): number {
	return saveDrops.get(token) ?? 0;
}

function bumpSaveDrop(token: string): number {
	const gen = saveDropGen(token) + 1;
	saveDrops.delete(token);
	saveDrops.set(token, gen);
	evictOldest(saveDrops, SAVE_DROPS_MAX);
	return gen;
}

function bumpDropSeq(token: string): number {
	const seq = (dropSeq.get(token) ?? 0) + 1;
	dropSeq.delete(token);
	dropSeq.set(token, seq);
	evictOldest(dropSeq, SAVE_DROPS_MAX);
	return seq;
}

function rememberBlob(
	token: string,
	rev: string | undefined,
	raw: string,
	kvAt = Date.now(),
) {
	blobMem.delete(token);
	blobMem.set(token, { rev, raw, at: Date.now(), kvAt });
	evictOldest(blobMem, BLOB_MEM_MAX);
}

function rememberToken(userId: string, token: string) {
	tokenMem.delete(userId);
	tokenMem.set(userId, { token, at: Date.now() });
	evictOldest(tokenMem, TOKEN_MEM_MAX);
}

export function forgetBound(userId: string, token?: string) {
	tokenGen += 1;
	tokenMem.delete(userId);
	if (token) blobMem.delete(token);
}

export function resetSaveBlobMemForTest() {
	blobMem.clear();
	tokenMem.clear();
	saveDrops.clear();
	dropSeq.clear();
}

// A hint only: the TapTap region that answered last is tried first on refresh
const sessionRegion = new Map<string, boolean>();
const SESSION_REGION_MAX = 500;

function rememberRegion(userId: string, global: boolean) {
	sessionRegion.delete(userId);
	sessionRegion.set(userId, global);
	evictOldest(sessionRegion, SESSION_REGION_MAX);
}

// The region a blob was saved under, read off its head: updateSave writes `session` then `global`
export function blobRegion(raw: string | undefined): boolean | undefined {
	const m = /^\{"session":"[^"]*","global":(true|false)/.exec(raw ?? "");
	return m ? m[1] === "true" : undefined;
}

export function asSessionToken(raw: unknown): string | undefined {
	if (typeof raw !== "string" || !raw) return;
	const trimmed = raw.replace(/\s/g, "");
	if (/^[a-z0-9A-Z]{25}$/.test(trimmed)) return trimmed;
	if (!raw.startsWith("{") && !raw.startsWith('"')) return;
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (typeof parsed === "string") return asSessionToken(parsed);
		if (parsed && typeof parsed === "object") {
			const o = parsed as Record<string, unknown>;
			return asSessionToken(o.d ?? o.sessionToken ?? o.token);
		}
	} catch {
		/* not json */
	}
}

// Always reads KV; seeds the memo for the card request
export async function getToken(
	rt: PhiRuntime,
	userId: string,
): Promise<string | undefined> {
	const gen = tokenGen;
	const token = asSessionToken(await rt.store.getSessionToken(userId));
	if (!token) tokenMem.delete(userId);
	else if (gen === tokenGen) rememberToken(userId, token);
	return token;
}

// getToken with a 10 s memo; misses are not remembered
export async function getBoundToken(
	rt: PhiRuntime,
	userId: string,
): Promise<string | undefined> {
	const hot = tokenMem.get(userId);
	if (hot && Date.now() - hot.at < SAVE_MEMO_MS) return hot.token;
	return getToken(rt, userId);
}

export const ALREADY_BOUND =
	"An account is already bound. Use `/phi account unbind` first, then bind again.";
export const NOT_BOUND =
	"No account is bound. Use `/phi account qrcode` (or `/phi account bind`) first.";

async function setToken(rt: PhiRuntime, userId: string, token: string) {
	bumpDropSeq(token);
	await rt.store.setSessionToken(userId, token);
}

// Another account sharing the save needs a refresh; score history is kept
export async function clearUser(rt: PhiRuntime, userId: string) {
	sessionRegion.delete(userId);
	const token = asSessionToken(await rt.store.getSessionToken(userId));
	if (token) bumpSaveDrop(token);
	forgetBound(userId, token);
	await rt.store.clearLocalCredentials(userId);
	if (token) scheduleDropSave(rt, token);
	return Boolean(token);
}

function scheduleDropSave(rt: PhiRuntime, token: string) {
	const seq = bumpDropSeq(token);
	runInBackground(
		Promise.resolve().then(() => {
			if (dropSeq.get(token) !== seq) return;
			return rt.store.clearSessionSave(token);
		}),
		(err) =>
			logger.warn(
				`unbound save cleanup failed: ${err instanceof Error ? err.message : err}`,
			),
	);
}

function dropSave(rt: PhiRuntime, token: string) {
	bumpSaveDrop(token);
	scheduleDropSave(rt, token);
}

export async function loadSave(rt: PhiRuntime, db: Kv, userId: string) {
	const token = await getToken(rt, userId);
	if (!token) return undefined;
	return loadSaveByToken(rt, db, token);
}

export type MemoOpts = { memo?: boolean };

export async function readSaveRaw(
	db: Pick<Kv, "get"> & {
		pointed?: (key: string) => Promise<boolean> | boolean;
	},
	token: string,
	opts: MemoOpts = {},
): Promise<string | undefined> {
	const hot = blobMem.get(token);
	if (
		hot &&
		opts.memo &&
		Date.now() - hot.at < SAVE_MEMO_MS &&
		!(await db.pointed?.(SAVE(token)))
	)
		return hot.raw;
	const drop = saveDropGen(token);
	const raw = await db.get(SAVE(token));
	// An unbind deleted the blob during this read: hand it out once, never memo it
	if (drop !== saveDropGen(token)) return raw;
	if (raw) rememberBlob(token, hot?.raw === raw ? hot.rev : undefined, raw);
	else blobMem.delete(token);
	return raw;
}

export async function loadSaveByToken(
	rt: PhiRuntime,
	db: Kv,
	token: string,
	opts: MemoOpts = {},
) {
	const raw = await readSaveRaw(db, token, opts);
	if (!raw) return undefined;
	await ensureSongInfo();
	let parsed: SavePayload;
	try {
		parsed = JSON.parse(raw) as SavePayload;
	} catch (err) {
		logger.warn(
			`corrupt cached save json skipped: ${err instanceof Error ? err.message : err}`,
		);
		blobMem.delete(token);
		return undefined;
	}
	return new rt.Save(parsed);
}

export function saveIdentity(
	saveInfo:
		| {
				gameFile?: { url?: string };
				modifiedAt?: { iso?: Date | string };
				summary?: { updatedAt?: string | Date };
		  }
		| undefined,
): string {
	const raw = String(saveInfo?.gameFile?.url || "");
	let file = raw;
	if (raw) {
		try {
			const u = new URL(raw.includes("://") ? raw : `https://${raw}`);
			file = `${u.host}${u.pathname}`;
		} catch {
			file = raw.split("?")[0] || raw;
		}
	}
	const iso = saveInfo?.modifiedAt?.iso ?? saveInfo?.summary?.updatedAt;
	const ms =
		iso instanceof Date ? iso.getTime() : Date.parse(String(iso || ""));
	const stamp = Number.isFinite(ms) ? String(ms) : "";
	return file || stamp ? `${file}|${stamp}` : "";
}

function saveRev(
	saveInfo:
		| { gameFile?: { url?: string }; modifiedAt?: { iso?: Date | string } }
		| undefined,
): string | undefined {
	return saveIdentity(saveInfo) || undefined;
}

function saveZipHop(url: string | undefined): string {
	if (!url) return "";
	try {
		return tapCnProxyUrl(url) ? " via tap-proxy" : "";
	} catch {
		return "";
	}
}

async function fetchSaveInfo(rt: PhiRuntime, token: string, global: boolean) {
	const user = new rt.PhigrosUser(token, global);
	await user.getSaveInfo();
	return user;
}

function attemptText(global: boolean, err: unknown): string {
	const name = err instanceof Error ? err.name : typeof err;
	const status =
		isPhigrosCloudError(err) || isTapApiError(err) ? err.status : undefined;
	const code = isPhigrosCloudError(err) ? err.code : undefined;
	return `${global ? "gb" : "cn"} ${name} ${status ?? "-"} ${code ?? "-"}`;
}

export type UpdateSaveOpts = {
	token?: string;
	bound?: string;
	global?: boolean;
	replace?: boolean;
};

export async function updateSave(
	rt: PhiRuntime,
	db: Kv,
	userId: string,
	opts: UpdateSaveOpts = {},
) {
	return withDiscordUid(userId, () => updateSaveFor(rt, db, userId, opts));
}

function quiet<T>(job: Promise<T>): Promise<T> {
	job.catch(() => undefined);
	return job;
}

async function withUnlocks(
	user: { buildRecord(): Promise<unknown>; unlocks?: unknown },
	cached: Record<string, unknown>,
): Promise<{ obj: Record<string, unknown>; raw: string } | undefined> {
	logger.info("save has no unlock data yet, downloading it once");
	try {
		await user.buildRecord();
	} catch (err) {
		logger.warn(
			`unlock data not filled in: ${err instanceof Error ? err.message : err}`,
		);
		return undefined;
	}
	if (!parseUnlocks(user.unlocks)) return undefined;
	const obj = { ...cached, unlocks: user.unlocks };
	return { obj, raw: JSON.stringify(obj) };
}

async function updateSaveFor(
	rt: PhiRuntime,
	db: Kv,
	userId: string,
	opts: UpdateSaveOpts = {},
) {
	const existing = opts.bound ?? (await getToken(rt, userId));
	if (opts.token && existing && !opts.replace) throw new Error(ALREADY_BOUND);
	const token = opts.token || existing;
	if (!token) throw new Error(NOT_BOUND);
	if (!/^[a-z0-9A-Z]{25}$/.test(token))
		throw new Error("SessionToken format is invalid (need 25 alphanumerics).");
	// An unbind during this refresh deletes the blob and the memo; this refresh must not bring either back
	const drop = saveDropGen(token);
	const gen = tokenGen;
	const unbound = () => drop !== saveDropGen(token);
	const bannedJob = quiet(rt.store.isSessionTokenBanned(token));
	const mem = blobMem.get(token);
	const hot =
		mem?.rev && Date.now() - mem.kvAt < SAVE_REV_TRUST_MS ? mem : undefined;
	const savedJob = hot ? undefined : quiet(readSaveRaw(db, token));
	const known =
		opts.global ?? sessionRegion.get(userId) ?? blobRegion(mem?.raw);
	const preferred = known ?? false;
	let user: InstanceType<PhiRuntime["PhigrosUser"]>;
	try {
		user = await fetchSaveInfo(rt, token, preferred);
	} catch (err) {
		// Only a guessed region tries the other host when the first one is down
		if (
			opts.global != null ||
			isSessionAcceptedError(err) ||
			(known != null && isTapApiFailure(err))
		)
			throw err;
		user = await fetchSaveInfo(rt, token, !preferred).catch((other) => {
			logger.warn(
				`region fallback failed (${known == null ? "guessed" : "remembered"}): ${attemptText(preferred, err)}; ${attemptText(!preferred, other)}`,
			);
			if (isSessionAcceptedError(other)) throw other;
			// The other host rejecting the token says nothing; the first one was down
			if (isTapRateLimited(err)) throw err;
			throw isTapApiFailure(err) && !isTapApiFailure(other) ? err : other;
		});
	}
	rememberRegion(userId, user.global);
	if (await bannedJob) throw new Error("This sessionToken is banned.");
	const rev = saveRev(user.saveInfo);
	// `bound`: the binding was written or re-read here; otherwise only renew a memo getToken made
	const remember = (raw: string, bound: boolean, kvAt?: number) => {
		if (!unbound()) rememberBlob(token, rev, raw, kvAt);
		if (gen !== tokenGen) return;
		if (bound || tokenMem.get(userId)?.token === token)
			rememberToken(userId, token);
	};
	const hop = saveZipHop(user.saveInfo?.gameFile?.url);
	const memHit = Boolean(hot?.rev && rev && hot.rev === rev);
	const cachedRaw = memHit
		? hot?.raw
		: await (savedJob ?? readSaveRaw(db, token));
	let cached: Record<string, unknown> | undefined;
	if (cachedRaw) {
		try {
			cached = JSON.parse(cachedRaw) as Record<string, unknown>;
		} catch {
			cached = undefined;
		}
	}
	// Written last, so a failure before it leaves the earlier binding (and its save) as it was
	const writeToken = async () => {
		if (token === existing) return;
		await Promise.all([
			setToken(rt, userId, token),
			db.set(TOKEN_USER(token), userId),
		]);
		if (existing) {
			forgetBound(userId, existing);
			dropSave(rt, existing);
		}
	};
	const stillBound = () =>
		opts.token
			? Promise.resolve(true)
			: rt.store.getSessionToken(userId).then(
					(raw) => asSessionToken(raw) === token,
					() => true,
				);
	if (
		cached?.gameRecord &&
		rev &&
		rev === saveRev(cached.saveInfo as Parameters<typeof saveRev>[0])
	) {
		logger.info(`save cache hit ${rev}${hop}${memHit ? " (mem)" : ""}`);
		const filled =
			cached && !parseUnlocks(cached.unlocks)
				? await withUnlocks(user, cached)
				: undefined;
		const save = new rt.Save((filled ? filled.obj : cached) as never);
		if (opts.token) await snapshotB30(db, userId, save);
		const gone = filled ? unbound() || !(await stillBound()) : false;
		const stored =
			filled && !gone
				? await db.set(SAVE(token), filled.raw).then(
						() => true,
						(err: unknown) => {
							logger.warn(
								`unlock data not stored: ${err instanceof Error ? err.message : err}`,
							);
							return false;
						},
					)
				: false;
		await writeToken();
		if (gone) blobMem.delete(token);
		else if (filled && stored) remember(filled.raw, true);
		else if (cachedRaw)
			remember(cachedRaw, Boolean(opts.token), memHit ? hot?.kvAt : undefined);
		return save;
	}
	logger.info(`save cache miss ${rev || "-"}${hop}`);
	const snapsJob = quiet(db.get(HISB30(userId)));
	const history = import("./history.ts");
	const historyJob = quiet(
		history.then((m) => m.readSaveHistoryRaw(db, token)),
	);
	await user.buildRecord();
	// Re-read the binding before writing the blob back, or the token outlives an unbind during the download
	const boundJob = stillBound();
	const orphaned = async () => unbound() || !(await boundJob);
	const payload = JSON.stringify({
		session: user.session,
		global: user.global,
		saveInfo: user.saveInfo,
		playerInfo: user.playerInfo,
		gameRecord: user.gameRecord,
		gameProgress: user.gameProgress,
		gameuser: user.gameuser,
		gamesettings: user.gamesettings,
		Recordver: user.Recordver,
		unlocks: user.unlocks,
		// Hand edits made on the website live in the blob; keep them so a bot sync does not wipe them
		manualEdits: cached?.manualEdits,
	});
	const save = new rt.Save(user as unknown as SavePayload);
	await Promise.all([
		orphaned().then((gone) => {
			if (gone) logger.info("save not cached: unbound during the refresh");
			else return db.set(SAVE(token), payload);
		}),
		orphaned().then((gone) =>
			gone ? undefined : snapshotB30(db, userId, save, snapsJob),
		),
		history
			.then((m) =>
				m
					.applySaveToHistory(rt, db, token, save, historyJob)
					.catch((err: unknown) => {
						logger.warn(
							`history not saved, retrying: ${err instanceof Error ? err.message : err}`,
						);
						return m.applySaveToHistory(rt, db, token, save);
					}),
			)
			.catch((err: unknown) => {
				logger.error(
					`history not saved: ${err instanceof Error ? err.message : err}`,
				);
			}),
	]);
	await writeToken();
	// Unbound elsewhere: that unbind deleted the blob, so forget the copy read above
	if (await orphaned()) blobMem.delete(token);
	else remember(payload, true);
	return save;
}

export async function snapshotB30(
	db: Kv,
	userId: string,
	save: Save,
	prev?: Promise<string | undefined>,
) {
	const key = HISB30(userId);
	let b19: ReturnType<Save["getB19"]>;
	try {
		b19 = save.getB19(33);
	} catch {
		return;
	}
	let stored: unknown[] = [];
	try {
		const raw = await (prev ?? db.get(key));
		const parsed = raw ? JSON.parse(raw) : [];
		if (Array.isArray(parsed)) stored = parsed;
	} catch {
		stored = [];
	}
	const row = {
		t: Date.now(),
		rks: save.saveInfo?.summary?.rankingScore,
		phi: (b19.phi || []).flatMap((x) =>
			x ? [{ id: x.id, rank: x.rank }] : [],
		),
		b27: (b19.b19_list || [])
			.slice(0, 27)
			.map((x) => ({ id: x.id, rank: x.rank })),
	};
	const next = Array.isArray(stored) ? [...stored, row] : [row];
	while (next.length > 40) next.shift();
	await db.set(key, JSON.stringify(next));
}

export function moneyText(money: number[] | undefined) {
	const m = money || [0, 0, 0, 0, 0];
	return (
		`${m[4] ? `${m[4]}PiB ` : ""}${m[3] ? `${m[3]}TiB ` : ""}${m[2] ? `${m[2]}GiB ` : ""}${m[1] ? `${m[1]}MiB ` : ""}${m[0] ? `${m[0]}KiB ` : ""}`.trim() ||
		"0KiB"
	);
}
