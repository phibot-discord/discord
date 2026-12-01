import assert from "node:assert/strict";
import test from "node:test";
import { POSTED_IMAGE } from "../plugins/phi/lib/send-card.ts";
import {
	cardDownloadFilename,
	cardEtag,
	cardFilenameFromCacheKey,
	cardR2Keys,
} from "./cache.ts";
import {
	CARD_DISPLAY,
	type CardImageCacheInput,
	cardCacheInput,
	cardCacheParts,
	cardEncodingPart,
	cardSlot,
	parseCachedHeight,
} from "./card-image-cache.ts";
import { publicObjectUrl } from "./r2.ts";

function sample(over: Partial<CardImageCacheInput> = {}): CardImageCacheInput {
	return {
		kind: "b30",
		userId: "user",
		saveRevision: "save-a",
		locale: "locale:zh",
		epoch: "0",
		count: "33",
		theme: "default",
		analysisFlag: "a1",
		tagFlag: "t1",
		statsFlag: "s1",
		avgFlag: "avg:all:blue",
		background: "random",
		style: "classic",
		renderVersion: "v32",
		...over,
	};
}

test("same save + language + bust epoch reuse the JPEG cache id", () => {
	const a = cardEtag(cardCacheParts(sample(), "jpeg"));
	const b = cardEtag(cardCacheParts(sample(), "jpeg"));
	assert.equal(a, b);
});

test("save, language, or cache bypass each get a new JPEG cache id", () => {
	const base = cardEtag(cardCacheParts(sample(), "jpeg"));
	assert.notEqual(
		base,
		cardEtag(cardCacheParts(sample({ saveRevision: "save-b" }), "jpeg")),
	);
	assert.notEqual(
		base,
		cardEtag(cardCacheParts(sample({ locale: "locale:en" }), "jpeg")),
	);
	assert.notEqual(
		base,
		cardEtag(cardCacheParts(sample({ epoch: "123" }), "jpeg")),
	);
});

test("a new levels revision gets a new JPEG cache id and keeps the slot version", () => {
	const a = sample({ levels: "0123456789abcdef" });
	const b = sample({ levels: "fedcba9876543210" });
	assert.notDeepEqual(cardCacheParts(a, "jpeg"), cardCacheParts(b, "jpeg"));
	assert.notEqual(
		cardEtag(cardCacheParts(a, "jpeg")),
		cardEtag(cardCacheParts(b, "jpeg")),
	);
	assert.equal(
		cardSlot(a, CARD_DISPLAY).version,
		cardSlot(b, CARD_DISPLAY).version,
	);
	assert.equal(
		cardSlot(a, CARD_DISPLAY).version,
		cardSlot(sample(), CARD_DISPLAY).version,
	);
	const parts = cardCacheParts(a, "jpeg");
	assert.equal(parts.at(-3), "lv:0123456789ab");
	assert.equal(parts.at(-2), "v32");
});

test("no levels revision keeps today's id", () => {
	const today = [
		"b30",
		"user",
		"save-a",
		"locale:zh",
		"fast",
		"0",
		"33",
		"default",
		"a1",
		"t1",
		"s1",
		"avg:all:blue",
		"random",
		"v32",
		"jpeg",
	];
	assert.deepEqual(cardCacheParts(sample(), "jpeg"), today);
	assert.deepEqual(cardCacheParts(sample({ levels: "" }), "jpeg"), today);
	assert.ok(
		!cardCacheParts(sample(), "height").some((p) => p.startsWith("lv:")),
	);
});

test("same save + language reuse the height cache id", () => {
	const a = cardEtag(cardCacheParts(sample(), "height"));
	const b = cardEtag(cardCacheParts(sample(), "height"));
	assert.equal(a, b);
	assert.notEqual(a, cardEtag(cardCacheParts(sample(), "jpeg")));
});

test("save or language each get a new height cache id", () => {
	const base = cardEtag(cardCacheParts(sample(), "height"));
	assert.notEqual(
		base,
		cardEtag(cardCacheParts(sample({ saveRevision: "save-b" }), "height")),
	);
	assert.notEqual(
		base,
		cardEtag(cardCacheParts(sample({ locale: "locale:en" }), "height")),
	);
});

test("cache bypass keeps the height id when save and language stay", () => {
	assert.equal(
		cardEtag(cardCacheParts(sample(), "height")),
		cardEtag(cardCacheParts(sample({ epoch: "123" }), "height")),
	);
});

test("enabling tags after a t0 render must not reuse the t0 etag", () => {
	const off = cardEtag(cardCacheParts(sample({ tagFlag: "t0" }), "jpeg"));
	const on = cardEtag(cardCacheParts(sample({ tagFlag: "t1" }), "jpeg"));
	assert.notEqual(on, off);
});

test("hiding the C / FC / AP counts gets a new JPEG cache id", () => {
	const shown = cardEtag(cardCacheParts(sample({ statsFlag: "s1" }), "jpeg"));
	const hidden = cardEtag(cardCacheParts(sample({ statsFlag: "s0" }), "jpeg"));
	assert.notEqual(shown, hidden);
});

test("theme or analysis changes get a new JPEG cache id", () => {
	const base = cardEtag(cardCacheParts(sample(), "jpeg"));
	assert.notEqual(
		base,
		cardEtag(cardCacheParts(sample({ theme: "dark" }), "jpeg")),
	);
	assert.notEqual(
		base,
		cardEtag(cardCacheParts(sample({ analysisFlag: "a0" }), "jpeg")),
	);
});

test("b30 avg bar setting changes get a new JPEG cache id", () => {
	const base = cardEtag(cardCacheParts(sample(), "jpeg"));
	assert.notEqual(
		base,
		cardEtag(cardCacheParts(sample({ avgFlag: "avg:none" }), "jpeg")),
	);
	assert.notEqual(
		base,
		cardEtag(cardCacheParts(sample({ avgFlag: "avg:b30:red" }), "jpeg")),
	);
	assert.notEqual(
		base,
		cardEtag(cardCacheParts(sample({ background: "Song.0" }), "jpeg")),
	);
});

test("the site's WebP and the bot's posted JPEG get keys of their own, apart from the old JPEG, under one version prefix", () => {
	const input = sample();
	const display = cardSlot(input, CARD_DISPLAY);
	const posted = cardSlot(input, POSTED_IMAGE);
	const old = {
		...posted,
		variant: cardCacheParts(input, "jpeg").join("|"),
	};
	const keys = [display, posted, old].map((slot) => cardR2Keys(slot));
	assert.match(keys[0]?.key ?? "", /\.webp$/);
	assert.match(keys[1]?.key ?? "", /\.jpg$/);
	assert.match(keys[2]?.key ?? "", /\.jpg$/);
	assert.equal(new Set(keys.map((k) => k.key)).size, 3);
	for (const k of keys) {
		assert.equal(k.current, keys[0]?.current);
		assert.ok(k.key.startsWith(k.current));
	}
	assert.equal(cardEncodingPart(CARD_DISPLAY), "webp80");
	assert.equal(cardEncodingPart(POSTED_IMAGE), "jpeg95");
	assert.equal(cardCacheParts(input, "height").includes("webp80"), false);
});

test("parseCachedHeight keeps measured pixel heights", () => {
	assert.equal(parseCachedHeight(4320), 4320);
	assert.equal(parseCachedHeight("4320"), 4320);
	assert.equal(parseCachedHeight(64), undefined);
	assert.equal(parseCachedHeight("nope"), undefined);
});

test("download filename comes from the card kind in the cache key", () => {
	assert.equal(cardDownloadFilename("b30"), "b30.jpg");
	assert.equal(
		cardFilenameFromCacheKey("phi:webCard:png:x30:user:abcdef"),
		"x30.jpg",
	);
});

test("public object URL is the R2 custom domain plus key", () => {
	assert.equal(
		publicObjectUrl("web-cards/phi:webCard:png:b30:u:etag.jpg", {
			accountId: "a",
			apiToken: "t",
			bucket: "phi-web-assets",
			prefix: "original_ill",
			htmlPrefix: "html",
			publicBase: "https://r2.example.test",
		}),
		"https://r2.example.test/web-cards/phi%3AwebCard%3Apng%3Ab30%3Au%3Aetag.jpg",
	);
});

test("classic style adds no key part; other styles get their own JPEG and height ids", () => {
	const classic = cardCacheParts(sample(), "jpeg");
	assert.ok(!classic.some((p) => p.startsWith("style:")));
	assert.deepEqual(classic, cardCacheParts(sample({ style: "" }), "jpeg"));
	for (const suffix of ["jpeg", "height"] as const) {
		const a = cardEtag(cardCacheParts(sample(), suffix));
		const b = cardEtag(cardCacheParts(sample({ style: "table" }), suffix));
		const c = cardEtag(cardCacheParts(sample({ style: "portrait" }), suffix));
		assert.notEqual(a, b);
		assert.notEqual(b, c);
	}
});

test("leaving P3 out of the SD adds a key part only while it is on", () => {
	const input = (sdExcludeP3?: boolean) =>
		cardCacheInput({
			kind: "b30",
			userId: "u",
			saveRevision: "s",
			locale: "en",
			epoch: "",
			count: 33,
			notes: {
				theme: "default",
				showB30Analysis: true,
				allowApiUsage: true,
				b30AvgKind: "all",
				b30AvgColor: "blue",
			},
			tagOn: true,
			statsOn: true,
			sdExcludeP3,
		});
	const parts = (v?: boolean) => cardCacheParts(input(v), "jpeg");
	assert.deepEqual(parts(), parts(false));
	assert.equal(parts(true).length, parts(false).length + 1);
	assert.ok(parts(true).includes("sd:xp3:2"));
	assert.notEqual(cardEtag(parts(true)), cardEtag(parts(false)));
});

test("the avg key follows the badge mode the card draws", () => {
	const flag = (notes: {
		allowApiUsage?: boolean;
		b30AvgKind?: string;
		b30AvgColor?: "red" | "gold" | "blue" | "green";
		rankScope?: "all" | "band" | "both";
		rankBandShow?: "place" | "percent";
	}) =>
		cardCacheInput({
			kind: "b30",
			userId: "u",
			saveRevision: "s",
			locale: "en",
			epoch: "",
			count: 33,
			notes: {
				theme: "default",
				showB30Analysis: true,
				allowApiUsage: notes.allowApiUsage ?? true,
				b30AvgKind: notes.b30AvgKind ?? "all",
				b30AvgColor: notes.b30AvgColor ?? "blue",
				rankScope: notes.rankScope,
				rankBandShow: notes.rankBandShow,
			},
			tagOn: true,
			statsOn: true,
		}).avgFlag;
	assert.equal(flag({}), "avg:all:blue");
	// A mode only the Discord bot knows is drawn as "all", so it shares that key
	assert.equal(flag({ b30AvgKind: "botOnly" }), "avg:all:blue");
	assert.equal(flag({ b30AvgKind: "" }), "avg:all:blue");
	assert.equal(flag({ b30AvgKind: "rank" }), "avg:rank:blue");
	// Rank's population: "all" keeps the old key; the others draw other numbers
	assert.equal(flag({ b30AvgKind: "rank", rankScope: "all" }), "avg:rank:blue");
	assert.equal(
		flag({ b30AvgKind: "rank", rankScope: "band" }),
		"avg:rank-band:blue",
	);
	assert.equal(
		flag({ b30AvgKind: "rank", rankScope: "both" }),
		"avg:rank-both:blue",
	);
	assert.equal(flag({ b30AvgKind: "top", rankScope: "both" }), "avg:top:blue");
	// What the ±0.05 badge shows: the place keeps the key, the share gets its own
	assert.equal(
		flag({ b30AvgKind: "rank", rankScope: "band", rankBandShow: "place" }),
		"avg:rank-band:blue",
	);
	assert.equal(
		flag({ b30AvgKind: "rank", rankScope: "both", rankBandShow: "percent" }),
		"avg:rank-both-pct:blue",
	);
	assert.equal(
		flag({ b30AvgKind: "rank", rankScope: "all", rankBandShow: "percent" }),
		"avg:rank:blue",
	);
	// B30 average is no longer offered: a stored one draws as Average
	assert.equal(flag({ b30AvgKind: "b30", b30AvgColor: "red" }), "avg:all:red");
	assert.equal(flag({ b30AvgKind: "none" }), "avg:none:blue");
	assert.equal(flag({ allowApiUsage: false, b30AvgKind: "rank" }), "avg:none");
	// API usage off also hides the tag radar and live lookups, and nothing else
	// in the key records it: it must never share a key with kind "none"
	assert.notEqual(
		flag({ allowApiUsage: false, b30AvgKind: "all" }),
		flag({ b30AvgKind: "none" }),
	);
});

type KeyArgs = Parameters<typeof cardCacheInput>[0];

const KEYS: {
	name: string;
	args: KeyArgs;
	display: string;
	posted: string;
	heightId: string;
}[] = [
	{
		name: "b30 flow card",
		args: {
			kind: "b30",
			userId: "u-flow",
			saveRevision: "saves.example/rev1|1790812800000",
			locale: "en",
			epoch: "",
			count: 33,
			notes: {
				theme: "default",
				showB30Analysis: true,
				allowApiUsage: true,
				b30AvgKind: "none",
				b30AvgColor: "blue",
			},
			tagOn: false,
			statsOn: true,
			sdExcludeP3: false,
			style: "classic",
			levels: "",
		},
		display:
			"cards/u-flow/b30/24ea31cb0d21a744-6dda9ea8ca52046ba2bbf53c673c5991.webp",
		posted:
			"cards/u-flow/b30/24ea31cb0d21a744-3b7fcc646457d7eca6b6a4f918ca4ba2.jpg",
		heightId: "5d2e67ead0eeee95bb48f686",
	},
	{
		name: "info ja portrait",
		args: {
			kind: "info",
			userId: "user.name@example",
			saveRevision: "saves.example/abc.save|1764547200000",
			locale: "ja",
			epoch: "1764547200000",
			count: 33,
			notes: {
				theme: "dark",
				showB30Analysis: true,
				allowApiUsage: false,
				b30AvgKind: "all",
				b30AvgColor: "gold",
				cardBackground: "Glaciaxion.0",
			},
			tagOn: true,
			statsOn: true,
			sdExcludeP3: false,
			style: "portrait",
			levels: "0123456789abcdef0123456789",
		},
		display:
			"cards/user_name_example/info/e87e78c863d4b79d-7f9802eeb281cf7dab3da75610bd0615.webp",
		posted:
			"cards/user_name_example/info/e87e78c863d4b79d-ef69d3223c87a2dda1906f9c5cec697e.jpg",
		heightId: "7e863ca162aa0fc0a29670f1",
	},
	{
		name: "update zh timeline",
		args: {
			kind: "update",
			userId: "861234567890123456",
			saveRevision: "saves.example/def.save|1764633600000",
			locale: "zh",
			epoch: "",
			count: 33,
			notes: {
				theme: "default",
				showB30Analysis: false,
				allowApiUsage: true,
				b30AvgKind: "rank",
				b30AvgColor: "blue",
				rankScope: "both",
				rankBandShow: "percent",
			},
			tagOn: true,
			statsOn: false,
			sdExcludeP3: false,
			style: "timeline",
			levels: "fedcba9876543210",
		},
		display:
			"cards/861234567890123456/update/bfc870c71279e64c-38de7751b8c72a3939acabf0236f3ed0.webp",
		posted:
			"cards/861234567890123456/update/bfc870c71279e64c-5544bfc6b19a9cdf89cc70a598a5454f.jpg",
		heightId: "dc823947daff6e14c2ba1a59",
	},
	{
		name: "song en unicode user",
		args: {
			kind: "song",
			userId: "ユーザー 1/x",
			saveRevision: "saves.example/ghi.save|1700000000000",
			locale: "en",
			epoch: "1700000000000",
			count: 33,
			notes: {
				theme: "default",
				showB30Analysis: true,
				allowApiUsage: true,
				b30AvgKind: "all",
				b30AvgColor: "blue",
			},
			tagOn: true,
			statsOn: true,
			sdExcludeP3: false,
			style: "classic",
			extra: "song:Glaciaxion.SunsetRay.0:AT:2026-12-01",
			levels: "abcdef",
		},
		display:
			"cards/_____1_x/song/93663fc6de57c38f-0cab43067909cba7399d0e15d065785f.webp",
		posted:
			"cards/_____1_x/song/93663fc6de57c38f-511ab4f0e31c290fbd074ceee7996132.jpg",
		heightId: "d34c56205c0f7c7960a4a604",
	},
	{
		name: "b30 table sd 45",
		args: {
			kind: "b30",
			userId: "42",
			saveRevision: "",
			locale: "en",
			epoch: "",
			count: 45,
			notes: {
				theme: "default",
				showB30Analysis: true,
				allowApiUsage: true,
				b30AvgKind: "top",
				b30AvgColor: "red",
			},
			tagOn: true,
			statsOn: true,
			sdExcludeP3: true,
			style: "table",
			levels: "",
		},
		display:
			"cards/42/b30/904b9761752ab153-ccbfe5aee0d43840a0fa2db468530cc5.webp",
		posted:
			"cards/42/b30/904b9761752ab153-764d134806f50ab44361612f717cb83a.jpg",
		heightId: "437fe23ad8d7d865cf0edee6",
	},
];

function keysOf(args: KeyArgs) {
	const input = cardCacheInput(args);
	return {
		display: cardR2Keys(cardSlot(input, CARD_DISPLAY)).key,
		posted: cardR2Keys(cardSlot(input, POSTED_IMAGE)).key,
		heightId: cardEtag(cardCacheParts(input, "height")),
	};
}

for (const v of KEYS) {
	test(`the site's display key and height id: ${v.name}`, () => {
		const got = keysOf(v.args);
		assert.equal(got.display, v.display);
		assert.equal(got.heightId, v.heightId);
	});
	test(`the bot's posted JPEG key stays put: ${v.name}`, () => {
		assert.equal(keysOf(v.args).posted, v.posted);
	});
}

test("an ACC floor draws another picture and gets keys of its own", () => {
	const [base] = KEYS;
	assert.ok(base);
	const acc = keysOf({ ...base.args, extra: "acc:99.5" });
	assert.notEqual(acc.posted, base.posted);
	assert.notEqual(acc.display, base.display);
	assert.ok(acc.posted.startsWith(base.posted.slice(0, -36)));
});
