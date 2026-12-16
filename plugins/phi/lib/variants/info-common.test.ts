import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { MEASURE_SLACK_PX } from "../../../../src/render/engine.ts";
import {
	buildChart,
	CHART_GUTTER,
	fitIntro,
	fmtKiB,
	infoView,
	nameMetaW,
	richPlain,
} from "./info-common.ts";

const GEO = {
	nameW: 380,
	nameMax: 44,
	nameMin: 22,
	introW: 1064,
	introMaxLines: 4,
	introMax: 22,
	introMin: 16,
	rks: { w: 496, h: 170 },
	data: { w: 496, h: 170 },
	acc: { w: 1064, h: 170 },
};

const stat = (o: Record<string, unknown>) => ({
	title: "IN",
	Rating: "V",
	unlock: 0,
	tot: 0,
	cleared: 0,
	fc: 0,
	phi: 0,
	real_score: 0,
	tot_score: 0,
	highest: 0,
	lowest: 0,
	...o,
});

test("richPlain keeps the visible text and turns <br> into newlines", () => {
	assert.equal(
		richPlain('Hi<br><span style="color:red">there</span> &amp; you\r'),
		"Hi\nthere & you",
	);
});

test("fmtKiB picks the largest unit that keeps the value readable", () => {
	assert.equal(fmtKiB(615412), "601 MiB");
	assert.equal(fmtKiB(1012), "1012 KiB");
	assert.equal(fmtKiB(5 * 1024 * 1024), "5.0 GiB");
});

test("fitIntro keeps line breaks, then flows short lines, then cuts", () => {
	const short = fitIntro("Hello there", 1064, {
		maxLines: 4,
		max: 22,
		min: 16,
	});
	assert.deepEqual(short && [short.px, short.lines], [22, 1]);
	const many = fitIntro("a<br>b<br>c<br>d<br>e<br>f", 1064, {
		maxLines: 4,
		max: 22,
		min: 16,
	});
	assert.ok(many);
	assert.ok(!many.html.includes("<br"));
	assert.equal(many.lines, 1);
	const long = fitIntro("word ".repeat(400), 300, {
		maxLines: 2,
		max: 18,
		min: 14,
	});
	assert.ok(long?.html.endsWith("…"));
	assert.equal(long?.px, 14);
	assert.equal(
		fitIntro("  <br> ", 300, { maxLines: 2, max: 18, min: 14 }),
		null,
	);
});

test("buildChart maps up-from-min percentages into the plot, leaving the label gutter", () => {
	const c = buildChart(
		[
			[0, 0, 50, 100],
			[50, 100, 100, 50],
		],
		{ w: 300, h: 116 },
		{ yTop: "17", yBottom: "16", xTicks: [{ pct: 50, label: "mid" }] },
	);
	assert.ok(c);
	assert.equal(c.w, 300 - CHART_GUTTER);
	assert.equal(c.dots[0]?.y, 108);
	assert.equal(c.dots[1]?.y, 8);
	assert.equal(c.dots[0]?.x, 6);
	assert.equal(c.last.x, c.w - 6);
	assert.deepEqual(c.grid, [8, 58, 108]);
	assert.equal(c.xTicks[0]?.anchor, "middle");
	assert.equal(
		buildChart([], { w: 300, h: 116 }, { yTop: "", yBottom: "", xTicks: [] }),
		null,
	);
});

test("infoView: progress per difficulty, totals, hidden empty bits", () => {
	const v = infoView(
		{
			gameuser: {
				PlayerId: "<b>Name</b>",
				rks: 16.56144,
				ChallengeMode: 0,
				ChallengeModeRank: 0,
				data: "0KiB",
				avatar: "Introduction",
				selfIntro: "",
			},
			userstats: [
				stat({ unlock: 10, tot: 20, Rating: "phi" }),
				stat({
					unlock: 4,
					tot: 20,
					cleared: 2,
					fc: 1,
					phi: 1,
					real_score: 1_980_000,
					tot_score: 2_000_000,
					highest: 12.7,
					lowest: 8.1,
				}),
			],
			rks_history: [[0, 0, 100, 100]],
			rks_range: [16.1, 16.5],
			rks_date: ["2026/07/06 09:52:47", "2026/09/21 09:52:47"],
		},
		"en",
		GEO,
		new Date("2026-10-07T04:00:00Z"),
	);
	assert.equal(v.rks, "16.5614");
	assert.equal(v.challenge, null);
	assert.equal(v.dataText, "");
	assert.equal(v.intro, null);
	const [ez, hd, inn] = v.levels;
	assert.equal(ez?.rating, "");
	assert.equal(ez?.empty, true);
	assert.equal(hd?.clearRate, "50.0%");
	assert.equal(hd?.fcPct, 25);
	assert.equal(hd?.scorePct, "99.00%");
	assert.equal(hd?.best, "12.70");
	assert.equal(inn?.unlocked, 0);
	assert.equal(v.totals.cleared, 2);
	assert.equal(v.totals.unlocked, 14);
	assert.equal(v.totals.clearRate, "14.3%");
	assert.equal(Math.round(v.totals.clearedPct * 10) / 10, 14.3);
	assert.equal(v.totals.empty, false);
	assert.equal(v.copy.rksLong, "Ranking score");
	assert.ok(v.charts.rks);
	assert.equal(v.charts.data, null);
	assert.deepEqual(
		v.charts.rks?.xTicks.map((t) => t.label),
		["2026/07/06", "2026/09/21"],
	);
	assert.equal(v.trends.length, 2);
	assert.equal(v.generated, "2026/10/07");
});

test("the generated date is the China date", () => {
	const v = infoView({}, "en", GEO, new Date("2026-10-06T20:00:00Z"));
	assert.equal(v.generated, "2026/10/07");
	assert.equal(v.totals.empty, true);
	assert.equal(v.totals.clearedPct, 0);
});

test("the band shows the player's own background only when the card says it is theirs", () => {
	const own = infoView(
		{
			gameuser: { backgroundurl: "/a/original_ill/ill/x.png", bannerOwn: true },
		},
		"en",
		GEO,
	);
	assert.equal(own.bannerOwn, true);
	const fallback = infoView(
		{ gameuser: { backgroundurl: "/a/original_ill/illLow/x.png" } },
		"en",
		GEO,
	);
	assert.equal(fallback.bannerOwn, false);
	assert.equal(
		infoView({ gameuser: { backgroundurl: "", bannerOwn: true } }, "en", GEO)
			.bannerOwn,
		false,
	);
	assert.equal(infoView({}, "en", GEO).bannerOwn, false);
});

test("nameMetaW reserves room for the challenge badge and the data text", () => {
	const meta = { clg: 240, dataPad: 120, dataPx: 22 };
	assert.equal(nameMetaW(undefined, true, "790MiB"), 0);
	assert.equal(nameMetaW(meta, false, ""), 0);
	assert.equal(nameMetaW(meta, true, ""), 240);
	const both = nameMetaW(meta, true, "790MiB 937KiB");
	assert.ok(both > 240 + 120);
	assert.equal(both, 240 + nameMetaW(meta, false, "790MiB 937KiB"));
});

test("a long name shrinks further when the challenge and data share its line", () => {
	const data = {
		gameuser: {
			PlayerId: "The Quick Brown Fox Jumps Over The Lazy Dog",
			ChallengeMode: 3,
			ChallengeModeRank: 51,
			data: "790MiB 937KiB",
		},
	};
	const geo = { ...GEO, nameW: 1028, nameMax: 34, nameMin: 12 };
	const alone = infoView(data, "en", geo);
	const shared = infoView(data, "en", {
		...geo,
		nameMeta: { clg: 240, dataPad: 120, dataPx: 22 },
	});
	assert.equal(alone.challenge?.rank, 51);
	assert.equal(alone.dataText, "790MiB 937KiB");
	assert.ok(shared.namePx < alone.namePx);
	const noMeta = infoView(
		{ gameuser: { ...data.gameuser, ChallengeMode: 0, data: "0KiB" } },
		"en",
		{ ...geo, nameMeta: { clg: 240, dataPad: 120, dataPx: 22 } },
	);
	assert.equal(noMeta.namePx, alone.namePx);
	assert.equal(noMeta.trends[1]?.value, "—");
});

test("the info cards size the bottom margin with the engine's measure slack", () => {
	for (const [name, prop] of [
		["info-table.css", "--it-measure-slack-h"],
		["info-portrait.css", "--ip-measure-slack-h"],
	] as const) {
		const css = readFileSync(join(process.cwd(), "plugins/phi/css", name), "utf8");
		const m = new RegExp(`${prop}: (\\d+)px;`).exec(css);
		assert.equal(Number(m?.[1]), MEASURE_SLACK_PX, name);
	}
});
