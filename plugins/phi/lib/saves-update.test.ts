import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import type { KvStore } from "../../../src/kv.ts";
import type { Kv } from "../../../src/sdk/index.ts";
import { kvKey } from "./const.ts";
import { initCredentials } from "./credentials.ts";
import { markSessionAccepted, PhigrosCloudError } from "./phigros.ts";
import type { PhiRuntime } from "./runtime.ts";
import { Save } from "./save.ts";
import {
	asSessionToken,
	blobRegion,
	clearUser,
	getBoundToken,
	getToken,
	readSaveRaw,
	resetSaveBlobMemForTest,
	updateSave,
} from "./saves.ts";
import { TapApiError } from "./tapapi.ts";

const TOKEN = "abcdefghijklmnopqrstuvwxy";
const SAVE_URL = "https://example.test/save.zip";
const SAVE_ISO = "2024-01-01T00:00:00.000Z";

const saveInfo = {
	gameFile: { url: SAVE_URL },
	modifiedAt: { iso: SAVE_ISO },
	summary: { rankingScore: 14.5, challengeModeRank: 0, updatedAt: SAVE_ISO },
	PlayerId: "p",
};

const UNLOCKS = {
	v: 1,
	collection: { alpa: [2, 2] },
	avatar: ["Glaciaxion"],
	single: [],
	illustration: [],
};

function cachedSave(global = false, unlocks: unknown = UNLOCKS) {
	return JSON.stringify({
		session: TOKEN,
		global,
		saveInfo,
		gameRecord: { song: [] },
		unlocks,
	});
}

function blobBeforeUnlocks() {
	return JSON.stringify({
		session: TOKEN,
		global: false,
		saveInfo,
		gameRecord: { song: [] },
	});
}

function mockRt(opts: {
	token?: string | null;
	log: string[];
	saveUrl?: string;
	getSaveInfo: (global: boolean) => Promise<void>;
	buildRecord?: () => Promise<void>;
}) {
	class FakeUser {
		session: string;
		global: boolean;
		saveInfo = {
			gameFile: { url: opts.saveUrl ?? SAVE_URL },
			modifiedAt: { iso: new Date(SAVE_ISO) },
			summary: { rankingScore: 14.5, challengeModeRank: 0 },
			PlayerId: "p",
		};
		playerInfo = {};
		gameRecord = { song: [] };
		gameProgress = undefined;
		gameuser = undefined;
		gamesettings = undefined;
		Recordver = 1;
		unlocks: unknown = UNLOCKS;
		constructor(session: string, global = false) {
			this.session = session;
			this.global = global;
			opts.log.push(`user:${global}`);
		}
		async getSaveInfo() {
			opts.log.push("taptap");
			await opts.getSaveInfo(this.global);
			return this.saveInfo;
		}
		async buildRecord() {
			opts.log.push("download");
			await opts.buildRecord?.();
		}
	}
	return {
		PhigrosUser: FakeUser,
		Save,
		store: {
			getSessionToken: async () => {
				opts.log.push("kv:token");
				return opts.token === null ? "" : (opts.token ?? TOKEN);
			},
			isSessionTokenBanned: async () => false,
			setSessionToken: async () => {
				opts.log.push("set:token");
			},
			clearLocalCredentials: async () => {
				opts.log.push("del:token");
			},
			clearSessionSave: async (token: string) => {
				opts.log.push(`del:${kvKey("save", token)}`);
			},
		},
	} as unknown as PhiRuntime;
}

function mockDb(opts: { log: string[]; save?: string }) {
	const saveKey = kvKey("save", TOKEN);
	return {
		get: async (key: string) => {
			opts.log.push(`kv:${key}`);
			return key === saveKey ? opts.save : undefined;
		},
		set: async (key: string) => {
			opts.log.push(`set:${key}`);
		},
		del: async () => undefined,
		keys: async () => [],
		ping: async () => "PONG",
		close: async () => undefined,
	} satisfies Kv;
}

beforeEach(() => resetSaveBlobMemForTest());

test("asSessionToken accepts a raw 25-char token and unwraps JSON", () => {
	assert.equal(
		asSessionToken("abcdefghijklmnopqrstuvwxy"),
		"abcdefghijklmnopqrstuvwxy",
	);
	assert.equal(
		asSessionToken(JSON.stringify({ d: "abcdefghijklmnopqrstuvwxy" })),
		"abcdefghijklmnopqrstuvwxy",
	);
	assert.equal(asSessionToken(""), undefined);
	assert.equal(asSessionToken("short"), undefined);
});

const SAVE_KEY = kvKey("save", TOKEN);
const HISB30_KEY = (userId: string) => kvKey("hisb30", userId);
const HISTORY_KEY = kvKey("history", TOKEN);

test("failed TapTap fetch reads only the save blob and writes nothing", async () => {
	const log: string[] = [];
	const rt = mockRt({
		log,
		getSaveInfo: async () => {
			throw new TapApiError("TapAPI timed out", true);
		},
	});
	const db = mockDb({ log, save: cachedSave() });
	await assert.rejects(
		() => updateSave(rt, db, "tap-timeout", { bound: TOKEN }),
		(err: unknown) => err instanceof TapApiError,
	);
	assert.deepEqual(log, [
		`kv:${SAVE_KEY}`,
		"user:false",
		"taptap",
		"user:true",
		"taptap",
	]);
});

test("the save blob read overlaps the TapTap call", async () => {
	const log: string[] = [];
	const rt = mockRt({
		log,
		getSaveInfo: async () => {
			assert.ok(log.includes(`kv:${SAVE_KEY}`));
		},
	});
	const db = mockDb({ log, save: cachedSave() });
	await updateSave(rt, db, "tap-overlap");
	assert.equal(log.includes("download"), false);
});

test("refresh with the caller's token: no token read, no token rewrite", async () => {
	const log: string[] = [];
	const rt = mockRt({ log, getSaveInfo: async () => undefined });
	const db = mockDb({ log, save: cachedSave() });
	await updateSave(rt, db, "refresh-same", { bound: TOKEN });
	assert.equal(log.includes("kv:token"), false);
	assert.equal(log.includes("set:token"), false);
	assert.equal(log.includes(`kv:${HISB30_KEY("refresh-same")}`), false);
	assert.equal(log.includes(`kv:${HISTORY_KEY}`), false);
});

test("a changed save reads the B30 ring and history during the download and writes in parallel", async () => {
	const log: string[] = [];
	let downloading!: () => void;
	const downloaded = new Promise<void>((r) => {
		downloading = r;
	});
	const rt = mockRt({
		log,
		saveUrl: "https://example.test/new-save.zip",
		getSaveInfo: async () => undefined,
		buildRecord: async () => {
			await new Promise((r) => setTimeout(r, 5));
			assert.ok(log.includes(`kv:${HISB30_KEY("changed")}`));
			assert.ok(log.includes(`kv:${HISTORY_KEY}`));
			downloading();
		},
	});
	const db = mockDb({ log, save: cachedSave() });
	await updateSave(rt, db, "changed", { bound: TOKEN });
	await downloaded;
	assert.equal(log.includes("set:token"), false, "same token is not rewritten");
	assert.ok(log.includes(`set:${SAVE_KEY}`));
	assert.ok(log.includes(`set:${HISB30_KEY("changed")}`));
	assert.ok(log.includes(`set:${HISTORY_KEY}`));
});

test("a history write that fails once is retried", async () => {
	const log: string[] = [];
	const rt = mockRt({
		log,
		saveUrl: "https://example.test/retry.zip",
		getSaveInfo: async () => undefined,
	});
	const kv = new Map<string, string>();
	const db: Kv = mockDb({ log, save: cachedSave() });
	let historyWrites = 0;
	db.set = async (key: string, value: string) => {
		log.push(`set:${key}`);
		if (key === HISTORY_KEY && historyWrites++ === 0)
			throw new Error("KV write failed");
		kv.set(key, value);
	};
	await updateSave(rt, db, "history-retry", { bound: TOKEN });
	assert.equal(historyWrites, 2);
	const stored = kv.get(HISTORY_KEY);
	assert.ok(stored, "history written on the second try");
	assert.equal(typeof JSON.parse(stored), "object");
});

test("a history read that fails once is retried", async () => {
	const log: string[] = [];
	const rt = mockRt({
		log,
		saveUrl: "https://example.test/read-retry.zip",
		getSaveInfo: async () => undefined,
	});
	const kv = new Map<string, string>();
	const db: Kv = mockDb({ log, save: cachedSave() });
	const get = db.get;
	let historyReads = 0;
	db.get = async (key: string) => {
		if (key === HISTORY_KEY && historyReads++ === 0) {
			log.push(`kv:${key}`);
			throw new Error("KV read failed");
		}
		return get(key);
	};
	db.set = async (key: string, value: string) => {
		log.push(`set:${key}`);
		kv.set(key, value);
	};
	await updateSave(rt, db, "history-read-retry", { bound: TOKEN });
	const stored = kv.get(HISTORY_KEY);
	assert.ok(stored, "history written after a fresh read");
	assert.equal(typeof JSON.parse(stored), "object");
	assert.equal(historyReads, 2);
});

test("binding a new token writes it", async () => {
	const log: string[] = [];
	const rt = mockRt({
		token: null,
		log,
		saveUrl: "https://example.test/fresh.zip",
		getSaveInfo: async () => undefined,
	});
	const db = mockDb({ log });
	await updateSave(rt, db, "fresh-bind", { token: TOKEN });
	assert.ok(log.includes("set:token"));
	assert.ok(log.includes(`set:${SAVE_KEY}`));
});

test("after a refresh the next card read is served from memory", async () => {
	const log: string[] = [];
	const rt = mockRt({
		log,
		saveUrl: "https://example.test/mem.zip",
		getSaveInfo: async () => undefined,
	});
	const db = mockDb({ log, save: cachedSave() });
	await updateSave(rt, db, "memo", { bound: TOKEN });
	log.length = 0;
	assert.equal(await getBoundToken(rt, "memo"), TOKEN);
	const raw = await readSaveRaw(db, TOKEN, { memo: true });
	assert.match(raw ?? "", /mem\.zip/);
	assert.deepEqual(log, [], "no KV reads");
});

test("token and save memo last 10 s and unbind forgets them", async () => {
	const log: string[] = [];
	const rt = mockRt({ log, getSaveInfo: async () => undefined });
	const db = mockDb({ log, save: cachedSave() });
	const orig = Date.now;
	let clock = 50_000_000;
	Date.now = () => clock;
	try {
		const memo = { memo: true };
		assert.equal(await getBoundToken(rt, "memo-ttl"), TOKEN);
		assert.ok(await readSaveRaw(db, TOKEN, memo));
		assert.equal(await getBoundToken(rt, "memo-ttl"), TOKEN);
		assert.ok(await readSaveRaw(db, TOKEN, memo));
		assert.deepEqual(log, ["kv:token", `kv:${SAVE_KEY}`]);
		clock += 10_001;
		await getBoundToken(rt, "memo-ttl");
		await readSaveRaw(db, TOKEN, memo);
		assert.equal(log.length, 4, "re-read after 10 s");
		assert.equal(await clearUser(rt, "memo-ttl"), true);
		log.length = 0;
		await getBoundToken(rt, "memo-ttl");
		await readSaveRaw(db, TOKEN, memo);
		assert.deepEqual(
			log,
			["kv:token", `kv:${SAVE_KEY}`],
			"unbind dropped the memo",
		);
	} finally {
		Date.now = orig;
	}
});

test("only a memo read is served from memory; a plain read goes to KV and refills it", async () => {
	const log: string[] = [];
	const db = mockDb({ log, save: cachedSave() });
	assert.ok(await readSaveRaw(db, TOKEN));
	assert.ok(await readSaveRaw(db, TOKEN));
	assert.equal(log.length, 2, "pages and refresh always read KV");
	assert.ok(await readSaveRaw(db, TOKEN, { memo: true }));
	assert.equal(log.length, 2, "the card route reuses the page's read");
});

test("a token read still in flight when the user unbinds does not bring the token back", async () => {
	const log: string[] = [];
	let release: () => void = () => undefined;
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	let slow = true;
	const rt = mockRt({ log, getSaveInfo: async () => undefined });
	const store = rt.store as unknown as {
		getSessionToken: () => Promise<string>;
	};
	store.getSessionToken = async () => {
		log.push("kv:token");
		if (slow) await gate;
		return TOKEN;
	};
	const stale = getBoundToken(rt, "race");
	slow = false;
	assert.equal(await clearUser(rt, "race"), true);
	release();
	assert.equal(await stale, TOKEN);
	log.length = 0;
	await getBoundToken(rt, "race");
	assert.deepEqual(log, ["kv:token"], "the late read was not remembered");
});

test("a missing token is not remembered", async () => {
	const log: string[] = [];
	const rt = mockRt({ token: null, log, getSaveInfo: async () => undefined });
	assert.equal(await getBoundToken(rt, "nobody"), undefined);
	assert.equal(await getToken(rt, "nobody"), undefined);
	assert.equal(await getBoundToken(rt, "nobody"), undefined);
	assert.equal(log.filter((x) => x === "kv:token").length, 3);
});

test("unknown region retries the other TapTap host before Cloudflare", async () => {
	const log: string[] = [];
	const rt = mockRt({
		log,
		getSaveInfo: async (global) => {
			if (!global) throw new Error("Phigros cloud 401 Unauthorized");
		},
	});
	const db = mockDb({ log, save: cachedSave() });
	await updateSave(rt, db, "gb-retry", { bound: TOKEN });
	assert.deepEqual(log.filter((step) => !step.startsWith("kv:")).slice(0, 4), [
		"user:false",
		"taptap",
		"user:true",
		"taptap",
	]);
	assert.equal(log.includes("download"), false);
});

test("bind with an explicit region does not retry the other TapTap host", async () => {
	const log: string[] = [];
	const rt = mockRt({
		token: null,
		log,
		getSaveInfo: async () => {
			throw new Error("Phigros cloud 401 Unauthorized");
		},
	});
	const db = mockDb({ log });
	await assert.rejects(() =>
		updateSave(rt, db, "bind-cn", { token: TOKEN, global: false }),
	);
	assert.deepEqual(log, ["kv:token", `kv:${SAVE_KEY}`, "user:false", "taptap"]);
});

test("an unknown region whose first TapTap host times out tries the other host and remembers it", async () => {
	const log: string[] = [];
	const rt = mockRt({
		log,
		getSaveInfo: async (global) => {
			if (!global) throw new TapApiError("TapAPI timed out", true);
		},
	});
	const db = mockDb({ log, save: cachedSave(true) });
	await updateSave(rt, db, "gb-timeout", { bound: TOKEN });
	assert.deepEqual(log.filter((step) => !step.startsWith("kv:")).slice(0, 4), [
		"user:false",
		"taptap",
		"user:true",
		"taptap",
	]);
	log.length = 0;
	await updateSave(rt, db, "gb-timeout", { bound: TOKEN });
	assert.deepEqual(
		log.filter((step) => step.startsWith("user:")),
		["user:true"],
		"the region that answered is tried first",
	);
});

test("an unknown region still reports TapTap down when the other host rejects the token", async () => {
	const log: string[] = [];
	const rt = mockRt({
		log,
		getSaveInfo: async (global) => {
			if (!global) throw new TapApiError("TapAPI timed out", true);
			throw new Error("Phigros cloud 400 Bad Request");
		},
	});
	const db = mockDb({ log, save: cachedSave() });
	await assert.rejects(
		() => updateSave(rt, db, "cn-down", { bound: TOKEN }),
		(err: unknown) => err instanceof TapApiError,
	);
	assert.deepEqual(
		log.filter((step) => step.startsWith("user:")),
		["user:false", "user:true"],
	);
});

test("a remembered region does not retry the other TapTap host when TapTap is down", async () => {
	const log: string[] = [];
	let down = false;
	const rt = mockRt({
		log,
		getSaveInfo: async () => {
			if (down) throw new TapApiError("TapAPI timed out", true);
		},
	});
	const db = mockDb({ log, save: cachedSave() });
	await updateSave(rt, db, "cn-known", { bound: TOKEN });
	down = true;
	log.length = 0;
	await assert.rejects(
		() => updateSave(rt, db, "cn-known", { bound: TOKEN }),
		(err: unknown) => err instanceof TapApiError,
	);
	assert.deepEqual(log, ["user:false", "taptap"]);
});

test("a save blob already in memory picks the TapTap host it was saved under", async () => {
	const log: string[] = [];
	const rt = mockRt({
		log,
		getSaveInfo: async (global) => {
			if (global) throw new TapApiError("TapAPI timed out", true);
		},
	});
	const db = mockDb({ log, save: cachedSave(true) });
	// The page view before the refresh read the blob on this instance
	assert.ok(await readSaveRaw(db, TOKEN));
	log.length = 0;
	await assert.rejects(
		() => updateSave(rt, db, "gb-blob", { bound: TOKEN }),
		(err: unknown) => err instanceof TapApiError,
	);
	assert.deepEqual(
		log.filter((step) => !step.startsWith("kv:")),
		["user:true", "taptap"],
		"no CN hop first, and no CN retry while GB is down",
	);
});

const empty = () => new Error("TK 对应存档列表为空，请检查是否同步存档QAQ！");
const userSteps = (log: string[]) =>
	log.filter((step) => step.startsWith("user:"));

function regionPair(
	log: string[],
	first: () => unknown,
	second: () => unknown,
	failing = true,
) {
	const state = { failing };
	const rt = mockRt({
		log,
		getSaveInfo: async (global) => {
			if (!state.failing) return;
			throw global ? second() : first();
		},
	});
	return { rt, state };
}

async function remembered(log: string[], userId: string, rt: PhiRuntime) {
	const db = mockDb({ log, save: cachedSave() });
	await updateSave(rt, db, userId, { bound: TOKEN });
	log.length = 0;
	return db;
}

test("a guessed region that accepted the session reports its own error and the other region is not tried", async () => {
	const log: string[] = [];
	const { rt } = regionPair(
		log,
		() => markSessionAccepted(empty()),
		() => new Error("Phigros cloud 400 "),
	);
	const db = mockDb({ log, save: cachedSave() });
	await assert.rejects(
		() => updateSave(rt, db, "accepted-guessed", { bound: TOKEN }),
		/存档列表为空/,
	);
	assert.deepEqual(userSteps(log), ["user:false"]);
});

test("a remembered region that accepted the session reports its own error and the other region is not tried", async () => {
	const log: string[] = [];
	const { rt, state } = regionPair(
		log,
		() => markSessionAccepted(empty()),
		() => new Error("Phigros cloud 400 "),
		false,
	);
	const db = await remembered(log, "accepted-known", rt);
	state.failing = true;
	await assert.rejects(
		() => updateSave(rt, db, "accepted-known", { bound: TOKEN }),
		/存档列表为空/,
	);
	assert.deepEqual(userSteps(log), ["user:false"]);
});

test("an outage after a guessed region accepted the session is not retried on the other region", async () => {
	const log: string[] = [];
	const { rt } = regionPair(
		log,
		() => markSessionAccepted(new TapApiError("TapAPI timed out", true)),
		() => new Error("Phigros cloud 400 "),
	);
	const db = mockDb({ log, save: cachedSave() });
	await assert.rejects(
		() => updateSave(rt, db, "accepted-outage", { bound: TOKEN }),
		(err: unknown) => err instanceof TapApiError,
	);
	assert.deepEqual(userSteps(log), ["user:false"]);
});

test("an error from a second region that accepted the session wins over the first region's outage", async () => {
	const log: string[] = [];
	const { rt } = regionPair(
		log,
		() => new TapApiError("TapAPI timed out", true),
		() => markSessionAccepted(empty()),
	);
	const db = mockDb({ log, save: cachedSave() });
	await assert.rejects(
		() => updateSave(rt, db, "accepted-second", { bound: TOKEN }),
		/存档列表为空/,
	);
});

test("a TapTap rate limit on the first region is reported when the other region also fails", async () => {
	const log: string[] = [];
	const { rt } = regionPair(
		log,
		() => new TapApiError("TapAPI 429 ", false, 429),
		() => new Error("Phigros cloud 400 "),
	);
	const db = mockDb({ log, save: cachedSave() });
	await assert.rejects(
		() => updateSave(rt, db, "limited-first", { bound: TOKEN }),
		(err: unknown) => err instanceof TapApiError && err.status === 429,
	);
});

test("when both regions are down the second region's outage is reported", async () => {
	const log: string[] = [];
	const { rt } = regionPair(
		log,
		() => new TapApiError("TapAPI timed out", true),
		() => new TapApiError("TapAPI 503 ", false, 503),
	);
	const db = mockDb({ log, save: cachedSave() });
	await assert.rejects(
		() => updateSave(rt, db, "both-down", { bound: TOKEN }),
		(err: unknown) => err instanceof TapApiError && err.status === 503,
	);
});

test("a remembered region that rejects the session still tries the other region and reports its error", async () => {
	const log: string[] = [];
	const { rt, state } = regionPair(
		log,
		() => new Error("Phigros cloud 401 first"),
		() => new Error("Phigros cloud 400 second"),
		false,
	);
	const db = await remembered(log, "rejected-known", rt);
	state.failing = true;
	await assert.rejects(
		() => updateSave(rt, db, "rejected-known", { bound: TOKEN }),
		/second/,
	);
	assert.deepEqual(userSteps(log), ["user:false", "user:true"]);
});

test("when both regions fail one log line names both attempts and carries no token", async () => {
	const log: string[] = [];
	const { rt } = regionPair(
		log,
		() => new PhigrosCloudError(`Phigros cloud 401 ${TOKEN}`, 401, 4242),
		() => new Error(`body text ${TOKEN}`),
	);
	const db = mockDb({ log, save: cachedSave() });
	const warns: string[] = [];
	const orig = console.warn;
	console.warn = (...args: unknown[]) => {
		warns.push(args.map(String).join(" "));
	};
	try {
		await assert.rejects(
			() => updateSave(rt, db, "both-fail-log", { bound: TOKEN }),
			/body text/,
		);
	} finally {
		console.warn = orig;
	}
	const lines = warns.filter((line) => line.includes("region fallback failed"));
	assert.equal(lines.length, 1);
	const [line] = lines as [string];
	assert.ok(line.includes("(guessed)"));
	assert.ok(line.includes("cn PhigrosCloudError 401 4242"));
	assert.ok(line.includes("gb Error - -"));
	assert.equal(line.includes(TOKEN), false);
	assert.equal(line.includes("body text"), false);
});

test("re-signed save URL with the same modified time does not re-download", async () => {
	const log: string[] = [];
	const rt = mockRt({
		log,
		saveUrl: `${SAVE_URL}?sign=rotated`,
		getSaveInfo: async () => undefined,
	});
	const db = mockDb({ log, save: cachedSave() });
	await updateSave(rt, db, "same-file");
	assert.equal(log.includes("download"), false);
});

const settle = () => new Promise((r) => setImmediate(r));

test("unbind deletes the save blob in the background, without listing users or touching the history", async () => {
	const log: string[] = [];
	const rt = mockRt({ log, getSaveInfo: async () => undefined });
	const db: Kv = mockDb({ log, save: cachedSave() });
	db.keys = async () => {
		log.push("list");
		return [];
	};
	db.del = async (key: string) => {
		log.push(`db-del:${key}`);
	};
	assert.equal(await clearUser(rt, "unbind-save"), true);
	await settle();
	assert.deepEqual(log, ["kv:token", "del:token", `del:${SAVE_KEY}`]);
	assert.equal(log.includes(`db-del:${HISTORY_KEY}`), false);
});

test("the credential store deletes exactly phi:save:<token>", async () => {
	const deleted: string[] = [];
	const store = initCredentials({
		del: async (...keys: Array<string | string[]>) => {
			deleted.push(...keys.flat());
			return keys.length;
		},
	} as unknown as KvStore);
	await store.clearSessionSave(TOKEN);
	assert.deepEqual(deleted, [SAVE_KEY]);
});

test("a refresh still downloading when the user unbinds writes neither the blob nor the memo back", async () => {
	const log: string[] = [];
	let release: () => void = () => undefined;
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	let downloading: () => void = () => undefined;
	const started = new Promise<void>((resolve) => {
		downloading = resolve;
	});
	const rt = mockRt({
		log,
		saveUrl: "https://example.test/changed.zip",
		getSaveInfo: async () => undefined,
		buildRecord: async () => {
			downloading();
			await gate;
		},
	});
	const db = mockDb({ log, save: cachedSave() });
	const refresh = updateSave(rt, db, "unbind-mid", { bound: TOKEN });
	await started;
	assert.equal(await clearUser(rt, "unbind-mid"), true);
	release();
	await refresh;
	await settle();
	assert.ok(log.includes(`del:${SAVE_KEY}`));
	assert.equal(log.includes(`set:${SAVE_KEY}`), false, "blob not re-created");
	assert.ok(log.includes(`set:${HISTORY_KEY}`), "score history still kept");
	log.length = 0;
	await getBoundToken(rt, "unbind-mid");
	await readSaveRaw(db, TOKEN, { memo: true });
	assert.deepEqual(log, ["kv:token", `kv:${SAVE_KEY}`], "nothing memoised");
});

test("a blob read still in flight when the user unbinds is not memoised", async () => {
	const log: string[] = [];
	let release: () => void = () => undefined;
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	const rt = mockRt({ log, getSaveInfo: async () => undefined });
	const db = mockDb({ log, save: cachedSave() });
	const get = db.get;
	let slow = true;
	db.get = async (key: string) => {
		if (slow) await gate;
		return get(key);
	};
	const stale = readSaveRaw(db, TOKEN);
	slow = false;
	assert.equal(await clearUser(rt, "unbind-read"), true);
	release();
	assert.ok(await stale, "the caller still gets what it read");
	log.length = 0;
	await readSaveRaw(db, TOKEN, { memo: true });
	assert.deepEqual(log, [`kv:${SAVE_KEY}`], "the late read was not remembered");
});

function liveBinding(rt: PhiRuntime, log: string[]) {
	const state = { bound: true };
	const store = rt.store as unknown as {
		getSessionToken: () => Promise<string>;
		clearLocalCredentials: () => Promise<void>;
	};
	store.getSessionToken = async () => {
		log.push("kv:token");
		return state.bound ? TOKEN : "";
	};
	store.clearLocalCredentials = async () => {
		log.push("del:token");
		state.bound = false;
	};
	return state;
}

test("a refresh whose binding another instance dropped during the download does not write the blob back", async () => {
	const log: string[] = [];
	const rt = mockRt({
		log,
		saveUrl: "https://example.test/gone.zip",
		getSaveInfo: async () => undefined,
		buildRecord: async () => {
			binding.bound = false;
		},
	});
	const binding = liveBinding(rt, log);
	const db = mockDb({ log, save: cachedSave() });
	await updateSave(rt, db, "gone-remote", { bound: TOKEN });
	assert.equal(log.includes(`set:${SAVE_KEY}`), false, "blob not re-created");
	assert.ok(log.includes(`set:${HISTORY_KEY}`), "score history still kept");
	log.length = 0;
	assert.equal(await getBoundToken(rt, "gone-remote"), undefined);
	await readSaveRaw(db, TOKEN, { memo: true });
	assert.deepEqual(log, ["kv:token", `kv:${SAVE_KEY}`], "nothing memoised");
});

test("an unbind between the caller's token read and the refresh writes back neither the blob nor the memo", async () => {
	const log: string[] = [];
	const rt = mockRt({
		log,
		saveUrl: "https://example.test/late.zip",
		getSaveInfo: async () => undefined,
	});
	liveBinding(rt, log);
	const db = mockDb({ log, save: cachedSave() });
	// refreshSaveFor reads the token, then waits on the ban check and cooldown
	const token = await getToken(rt, "late-unbind");
	assert.equal(await clearUser(rt, "late-unbind"), true);
	await updateSave(rt, db, "late-unbind", { bound: token });
	await settle();
	assert.ok(log.includes(`del:${SAVE_KEY}`));
	assert.equal(log.includes(`set:${SAVE_KEY}`), false, "blob not re-created");
	log.length = 0;
	assert.equal(await getBoundToken(rt, "late-unbind"), undefined);
	assert.deepEqual(log, ["kv:token"], "token not memoised again");
});

test("a cache-hit refresh after an unbind does not memo the token again", async () => {
	const log: string[] = [];
	const rt = mockRt({ log, getSaveInfo: async () => undefined });
	liveBinding(rt, log);
	const db = mockDb({ log, save: cachedSave() });
	const token = await getToken(rt, "late-hit");
	assert.equal(await clearUser(rt, "late-hit"), true);
	await updateSave(rt, db, "late-hit", { bound: token });
	assert.equal(log.includes("download"), false, "served from the cached blob");
	log.length = 0;
	assert.equal(await getBoundToken(rt, "late-hit"), undefined);
	assert.deepEqual(log, ["kv:token"]);
});

test("a remembered revision skips the KV read for 10 minutes, then a refresh rewrites a blob another instance deleted", async () => {
	const log: string[] = [];
	const rt = mockRt({
		log,
		saveUrl: "https://example.test/trust.zip",
		getSaveInfo: async () => undefined,
	});
	const kv = new Map<string, string>([[SAVE_KEY, cachedSave()]]);
	const db: Kv = mockDb({ log });
	db.get = async (key: string) => {
		log.push(`kv:${key}`);
		return kv.get(key);
	};
	db.set = async (key: string, value: string) => {
		log.push(`set:${key}`);
		kv.set(key, value);
	};
	const orig = Date.now;
	let clock = 80_000_000;
	Date.now = () => clock;
	try {
		await updateSave(rt, db, "trust", { bound: TOKEN });
		assert.match(kv.get(SAVE_KEY) ?? "", /trust\.zip/, "changed save written");
		// The other Discord account on this save unbinds on another instance
		kv.delete(SAVE_KEY);
		clock += 9 * 60_000;
		log.length = 0;
		await updateSave(rt, db, "trust", { bound: TOKEN });
		assert.deepEqual(
			log.filter((l) => l.includes(SAVE_KEY) || l === "download"),
			[],
			"inside the window the remembered revision is trusted",
		);
		clock += 60_001;
		log.length = 0;
		await updateSave(rt, db, "trust", { bound: TOKEN });
		assert.ok(log.includes(`kv:${SAVE_KEY}`), "KV read again");
		assert.ok(log.includes("download"));
		assert.match(kv.get(SAVE_KEY) ?? "", /trust\.zip/, "blob rewritten");
	} finally {
		Date.now = orig;
	}
});

function kvDb(log: string[], blob: string) {
	const kv = new Map<string, string>([[SAVE_KEY, blob]]);
	const db: Kv = mockDb({ log });
	db.get = async (key: string) => {
		log.push(`kv:${key}`);
		return kv.get(key);
	};
	db.set = async (key: string, value: string) => {
		log.push(`set:${key}`);
		kv.set(key, value);
	};
	return { kv, db };
}

test("a cached blob without unlock data downloads the save once and adds only that field", async () => {
	const log: string[] = [];
	const rt = mockRt({ log, getSaveInfo: async () => undefined });
	const before = blobBeforeUnlocks();
	const { kv, db } = kvDb(log, before);
	const save = await updateSave(rt, db, "fill", { bound: TOKEN });
	assert.ok(log.includes("download"));
	assert.deepEqual(
		log.filter((step) => step.startsWith("set:")),
		[`set:${SAVE_KEY}`],
		"no B30 snapshot, no history entry",
	);
	assert.equal(log.includes(`kv:${HISB30_KEY("fill")}`), false);
	assert.equal(log.includes(`kv:${HISTORY_KEY}`), false);
	const stored = kv.get(SAVE_KEY) ?? "";
	assert.deepEqual(JSON.parse(stored), {
		...JSON.parse(before),
		unlocks: UNLOCKS,
	});
	assert.equal(blobRegion(stored), false);
	assert.deepEqual(save.unlocks, UNLOCKS);
	assert.equal(save.saveInfo.PlayerId, "p");
	log.length = 0;
	await updateSave(rt, db, "fill", { bound: TOKEN });
	assert.equal(log.includes("download"), false, "filled in once");
	resetSaveBlobMemForTest();
	log.length = 0;
	const again = await updateSave(rt, db, "fill", { bound: TOKEN });
	assert.equal(
		log.includes("download"),
		false,
		"another instance reads it from KV",
	);
	assert.deepEqual(again.unlocks, UNLOCKS);
});

test("an unreadable gameKey stays stored as such and is not downloaded again", async () => {
	const log: string[] = [];
	const rt = mockRt({ log, getSaveInfo: async () => undefined });
	const { db } = kvDb(log, cachedSave(false, { v: 1, error: "format" }));
	const save = await updateSave(rt, db, "unreadable", { bound: TOKEN });
	assert.equal(log.includes("download"), false);
	assert.equal(log.includes(`set:${SAVE_KEY}`), false);
	assert.deepEqual(save.unlocks, { v: 1, error: "format" });
});

test("a fill-in whose download fails keeps the cached save, writes nothing and tries again next time", async () => {
	const log: string[] = [];
	const rt = mockRt({
		log,
		getSaveInfo: async () => undefined,
		buildRecord: async () => {
			throw new Error("下载存档失败 500");
		},
	});
	const { db } = kvDb(log, blobBeforeUnlocks());
	const save = await updateSave(rt, db, "fill-fail", { bound: TOKEN });
	assert.equal(save.unlocks, undefined);
	assert.equal(log.includes(`set:${SAVE_KEY}`), false);
	log.length = 0;
	await updateSave(rt, db, "fill-fail", { bound: TOKEN });
	assert.ok(log.includes("download"));
});

test("a fill-in that cannot be stored still hands back the save and is tried again next time", async () => {
	const log: string[] = [];
	const rt = mockRt({ log, getSaveInfo: async () => undefined });
	const { db } = kvDb(log, blobBeforeUnlocks());
	db.set = async (key: string) => {
		log.push(`set:${key}`);
		throw new Error("kv down");
	};
	const save = await updateSave(rt, db, "fill-unstored", { bound: TOKEN });
	assert.deepEqual(save.unlocks, UNLOCKS);
	assert.ok(log.includes(`set:${SAVE_KEY}`));
	log.length = 0;
	await updateSave(rt, db, "fill-unstored", { bound: TOKEN });
	assert.ok(log.includes("download"));
});

test("an unbind during the fill-in download writes neither the blob nor the memo back", async () => {
	const log: string[] = [];
	const rt = mockRt({
		log,
		getSaveInfo: async () => undefined,
		buildRecord: async () => {
			binding.bound = false;
		},
	});
	const binding = liveBinding(rt, log);
	const { db } = kvDb(log, blobBeforeUnlocks());
	await updateSave(rt, db, "fill-gone", { bound: TOKEN });
	assert.ok(log.includes("download"));
	assert.equal(log.includes(`set:${SAVE_KEY}`), false);
	log.length = 0;
	await readSaveRaw(db, TOKEN, { memo: true });
	assert.deepEqual(log, [`kv:${SAVE_KEY}`], "nothing memoised");
});

test("a changed save stores its unlock data with the new blob", async () => {
	const log: string[] = [];
	const rt = mockRt({
		log,
		saveUrl: "https://example.test/unlocks.zip",
		getSaveInfo: async () => undefined,
	});
	const { kv, db } = kvDb(log, blobBeforeUnlocks());
	await updateSave(rt, db, "changed-unlocks", { bound: TOKEN });
	const stored = JSON.parse(kv.get(SAVE_KEY) ?? "{}");
	assert.match(stored.saveInfo.gameFile.url, /unlocks\.zip/);
	assert.deepEqual(stored.unlocks, UNLOCKS);
});
