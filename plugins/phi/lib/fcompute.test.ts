import assert from "node:assert/strict";
import test from "node:test";
import { fCompute } from "./fcompute.ts";

test("text with replacement patterns ends", () => {
	const cases: [string, string][] = [
		["<b>$&</b>", "<b>$&amp;</b>"],
		["<i>$&</i>", "<i>$&amp;</i>"],
		["<color=red>$&</color>", '<span style="color:red">$&amp;</span>'],
		["$1", "$1"],
		["$'", "$&#39;"],
		["<b>$1</b>", "<b>$1</b>"],
		["<b>$'</b>", "<b>$&#39;</b>"],
	];
	for (const [input, expected] of cases) {
		const out = fCompute.convertRichText(input);
		assert.equal(out, expected, input);
	}
	assert.ok(fCompute.convertRichText("<b>$&</b>")?.includes("$&"));
	assert.ok(fCompute.convertRichText("<b>$1</b>")?.includes("$1"));
});

test("tags become markup", () => {
	assert.equal(fCompute.convertRichText("<b>x</b>"), "<b>x</b>");
	assert.equal(fCompute.convertRichText("<i>x</i>"), "<i>x</i>");
	assert.equal(
		fCompute.convertRichText("<color=#ff0000>x</color>"),
		'<span style="color:#ff0000">x</span>',
	);
	assert.equal(fCompute.convertRichText("<b><i>x</i></b>"), "<b><i>x</i></b>");
	assert.equal(
		fCompute.convertRichText("<color=red><b>x</b></color>"),
		'<span style="color:red"><b>x</b></span>',
	);
});

test("other markup is escaped", () => {
	assert.equal(fCompute.convertRichText("<script>"), "&lt;script&gt;");
	assert.equal(
		fCompute.convertRichText(`a & b "c" 'd'`),
		"a &amp; b &quot;c&quot; &#39;d&#39;",
	);
});

test("a colour that is not a plain colour becomes inherit", () => {
	assert.equal(
		fCompute.convertRichText("<color=red;background:url(x)>x</color>"),
		'<span style="color:inherit">x</span>',
	);
});

test("onlyText drops the tags", () => {
	assert.equal(fCompute.convertRichText("<b>x</b>", true), "x");
	assert.equal(fCompute.convertRichText("<color=red>y</color> z", true), "y z");
});

test("very long text is cut and still converts quickly", () => {
	const out = fCompute.convertRichText("<color=".repeat(200_000));
	assert.equal(typeof out, "string");
	assert.ok((out ?? "").length <= 12_000, String(out?.length));
});

test("a line break becomes <br>", () => {
	assert.equal(fCompute.convertRichText("a\nb"), "a<br>b");
	assert.equal(fCompute.convertRichText("a\n\rb"), "a<br>b");
});
