import assert from "node:assert/strict";
import test from "node:test";
import { parseIllLevels } from "./ill-levels.ts";

test("the jacket manifest keeps known levels of v1 bodies only", () => {
	const got = parseIllLevels({
		v: 1,
		songs: { "A.b": ["EZ", "SP", "AT"], "C.d": ["SP"], " ": ["EZ"] },
	});
	assert.deepEqual([...got], [["A.b", ["EZ", "AT"]]]);
	assert.equal(parseIllLevels({ v: 2, songs: { "A.b": ["EZ"] } }).size, 0);
});
