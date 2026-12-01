import assert from "node:assert/strict";
import test from "node:test";
import type { Context, Kv } from "../../../src/sdk/index.ts";
import myset from "../commands/account/myset.ts";
import theme from "../commands/fun/theme.ts";
import { kvKey } from "./const.ts";

const NOTES = kvKey("notes", "u1");

function store(
	seed: Record<string, unknown>,
	change?: (record: Record<string, unknown>) => Record<string, unknown>,
) {
	const map = new Map<string, string>([[NOTES, JSON.stringify(seed)]]);
	let reads = 0;
	let writes = 0;
	const db = {
		get: async (k: string) => {
			const value = map.get(k);
			if (k === NOTES) {
				reads++;
				if (reads === 1 && change && value) {
					map.set(NOTES, JSON.stringify(change(JSON.parse(value))));
				}
			}
			return value;
		},
		set: async (k: string, v: string) => {
			if (k === NOTES) writes++;
			map.set(k, v);
		},
	} as unknown as Kv;
	return {
		db,
		writes: () => writes,
		stored: () => JSON.parse(map.get(NOTES) ?? "null"),
	};
}

function context(db: Kv) {
	const replies: unknown[] = [];
	const ctx = {
		userId: "u1",
		isOwner: false,
		isAdmin: false,
		db,
		reply: async (payload: unknown) => {
			replies.push(payload);
		},
		service: () => ({}),
	} as unknown as Context;
	return { ctx, replies };
}

test("the settings command keeps a change made while it ran", async () => {
	const kv = store({ cardQuality: "high" }, (record) => ({
		...record,
		showTagAnalysis: false,
	}));
	const { ctx } = context(kv.db);
	await myset.execute(ctx, { field: "avgcolor", value: "red" });
	const raw = kv.stored();
	assert.equal(raw.b30AvgColor, "red");
	assert.equal(raw.showTagAnalysis, false);
	assert.equal(raw.cardQuality, "high");
	assert.equal(kv.writes(), 1);
});

test("clearing the background through the settings command stores an empty id", async () => {
	const kv = store({ cardBackground: "Song.A.0", peerWait: true });
	const { ctx } = context(kv.db);
	await myset.execute(ctx, { field: "background", value: "random" });
	const raw = kv.stored();
	assert.equal(raw.cardBackground, "");
	assert.equal(raw.peerWait, true);
});

test("an invalid settings value writes nothing", async () => {
	const kv = store({});
	const { ctx, replies } = context(kv.db);
	await myset.execute(ctx, { field: "avgcolor", value: "purple" });
	assert.equal(kv.writes(), 0);
	assert.equal(replies.length, 1);
});

test("the theme command changes only the theme", async () => {
	const kv = store({ peerWait: true, cardQuality: "high" });
	const { ctx } = context(kv.db);
	await theme.execute(ctx, { theme: "snow" });
	const raw = kv.stored();
	assert.equal(raw.theme, "snow");
	assert.equal(raw.peerWait, true);
	assert.equal(raw.cardQuality, "high");
	assert.equal(kv.writes(), 1);
});

test("the settings command no longer offers a card quality, and a stored one is left alone", async () => {
	const field = myset.options?.find((o) => o.name === "field");
	assert.ok(field?.choices?.length);
	assert.equal(
		field.choices.some((c) => c.value === "quality"),
		false,
	);
	assert.equal(/quality/i.test(myset.description), false);
	const kv = store({ cardQuality: "high" });
	for (const locale of ["en-US", "zh-CN", "ja"]) {
		const { ctx, replies } = context(kv.db);
		await myset.execute({ ...ctx, locale }, {});
		assert.equal(replies.length, 1);
		assert.equal(/quality|画质|画質/i.test(JSON.stringify(replies)), false);
	}
	assert.equal(kv.writes(), 0);
	assert.equal(kv.stored().cardQuality, "high");
});
