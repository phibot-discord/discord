import assert from "node:assert/strict";
import test from "node:test";
import { heightInputs } from "./card-paint-plan.ts";

test("a partial render neither uses nor records a height", () => {
	assert.deepEqual(heightInputs(true, "h", 900), {});
	assert.deepEqual(heightInputs(false, "h", 900), {
		heightKey: "h",
		height: 900,
	});
	assert.deepEqual(heightInputs(false, "h", undefined), {
		heightKey: "h",
		height: undefined,
	});
});
