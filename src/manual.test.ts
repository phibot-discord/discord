import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { kvKey } from "../plugins/phi/lib/const.ts";
import type { PhiRuntime } from "../plugins/phi/lib/runtime.ts";
import { Save } from "../plugins/phi/lib/save.ts";
import { resetSaveBlobMemForTest } from "../plugins/phi/lib/saves.ts";
import { bindAndLeaveManual } from "./manual.ts";
import type { Kv } from "./sdk/index.ts";

const TOKEN = "abcdefghijklmnopqrstuvwxy";
const SAVE_URL = "https://example.test/save.zip";
const SAVE_ISO = "2024-01-01T00:00:00.000Z";
const MANUAL_ROW = { t: 1, rks: 3, phi: [], b27: [] };

function fakeRt(banned = false) {
	class FakeUser {
		session: string;
		global: boolean;
		saveInfo = {
			gameFile: { url: SAVE_URL },
			modifiedAt: { iso: new Date(SAVE_ISO) },
			summary: { rankingScore: 14.5, challengeModeRank: 0 },
			PlayerId: "p",
		};
		constructor(session: string, global = false) {
			this.session = session;
			this.global = global;
		}
		async getSaveInfo() {
			return this.saveInfo;
		}
	}
	return {
		PhigrosUser: FakeUser,
		Save,
		store: {
			getSessionToken: async () => "",
			isSessionTokenBanned: async () => banned,
			setSessionToken: async () => undefined,
		},
	} as unknown as PhiRuntime;
}

function seededDb(userId: string, manual: boolean, failDeletes = false) {
	const saved = {
		session: TOKEN,
		global: false,
		saveInfo: {
			gameFile: { url: SAVE_URL },
			modifiedAt: { iso: SAVE_ISO },
			summary: {
				rankingScore: 14.5,
				challengeModeRank: 0,
				updatedAt: SAVE_ISO,
			},
			PlayerId: "p",
		},
		gameRecord: { song: [] },
	};
	const data = new Map<string, string>([
		[kvKey("save", TOKEN), JSON.stringify(saved)],
		[kvKey("hisb30", userId), JSON.stringify([MANUAL_ROW])],
	]);
	if (manual) {
		data.set(
			kvKey("manualSave", userId),
			JSON.stringify({ v: 1, records: [] }),
		);
	}
	const db = {
		get: async (key: string) => data.get(key),
		set: async (key: string, value: string) => {
			data.set(key, value);
		},
		del: async (key: string) => {
			if (failDeletes) throw new Error("kv down");
			data.delete(key);
		},
		keys: async () => [...data.keys()],
		ping: async () => "PONG",
		close: async () => undefined,
	} satisfies Kv;
	return { data, db };
}

function rowsOf(data: Map<string, string>, userId: string) {
	return JSON.parse(data.get(kvKey("hisb30", userId)) ?? "[]") as {
		t: number;
		rks: number;
	}[];
}

beforeEach(() => resetSaveBlobMemForTest());

test("a bind from web manual mode drops the manual profile and its B30 rows and keeps the snapshot the bind wrote", async () => {
	const { data, db } = seededDb("u1", true);
	const since = Date.now();
	const save = await bindAndLeaveManual(fakeRt(), db, "u1", TOKEN, false);
	assert.equal(save.saveInfo.PlayerId, "p");
	assert.equal(data.has(kvKey("manualSave", "u1")), false);
	const rows = rowsOf(data, "u1");
	assert.equal(rows.length, 1, JSON.stringify(rows));
	assert.equal(rows[0]?.rks, 14.5);
	assert.ok((rows[0]?.t ?? 0) >= since, JSON.stringify(rows));
});

test("a failed bind from web manual mode keeps the manual profile and its B30 rows", async () => {
	const { data, db } = seededDb("u2", true);
	await assert.rejects(
		bindAndLeaveManual(fakeRt(true), db, "u2", TOKEN, false),
		/banned/,
	);
	assert.equal(data.has(kvKey("manualSave", "u2")), true);
	assert.equal(data.get(kvKey("hisb30", "u2")), JSON.stringify([MANUAL_ROW]));
});

test("a bind without a manual profile keeps the B30 rows it had", async () => {
	const { data, db } = seededDb("u3", false);
	await bindAndLeaveManual(fakeRt(), db, "u3", TOKEN, false);
	const rows = rowsOf(data, "u3");
	assert.equal(rows.length, 2, JSON.stringify(rows));
	assert.deepEqual(rows[0], MANUAL_ROW);
});

test("a manual cleanup that fails does not fail the bind", async () => {
	const { data, db } = seededDb("u4", true, true);
	const save = await bindAndLeaveManual(fakeRt(), db, "u4", TOKEN, false);
	assert.equal(save.saveInfo.PlayerId, "p");
	assert.equal(data.has(kvKey("manualSave", "u4")), true);
});
