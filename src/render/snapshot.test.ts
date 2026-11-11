import assert from "node:assert/strict";
import test from "node:test";
import { isJapaneseDocument } from "./css.ts";
import { type TargetsSnap, targetsSnapHtml } from "./snapshot.ts";

const data: TargetsSnap = {
	brand: "PhiBot",
	host: "example.test",
	title: "Targets",
	player: "Player",
	meta: "",
	accent: "#fff",
	rows: [],
	labels: {
		song: "Song",
		constant: "Constant",
		acc: "Acc",
		target: "Target",
		empty: "None",
	},
};

test("a Japanese snapshot is marked Japanese", () => {
	assert.equal(
		isJapaneseDocument(targetsSnapHtml({ ...data, lang: "ja" })),
		true,
	);
	assert.equal(
		isJapaneseDocument(targetsSnapHtml({ ...data, lang: "zh-CN" })),
		false,
	);
	assert.equal(isJapaneseDocument(targetsSnapHtml(data)), false);
});
