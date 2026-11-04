import assert from "node:assert/strict";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { mirrorJackets } from "./ill-mirror.ts";

test("the mirror keeps current files, replaces changed ones and prunes the rest", async () => {
	const dest = mkdtempSync(join(tmpdir(), "ill-mirror-"));
	try {
		mkdirSync(join(dest, "ill"), { recursive: true });
		mkdirSync(join(dest, "illLow"), { recursive: true });
		mkdirSync(join(dest, ".git", "objects"), { recursive: true });
		mkdirSync(join(dest, "chartimg", "x"), { recursive: true });
		writeFileSync(join(dest, "ill", "A.png"), "aaaa");
		writeFileSync(join(dest, "illLow", "A.png"), "old");
		writeFileSync(join(dest, "chartimg", "x", "B.png"), "zz");
		writeFileSync(join(dest, ".git", "HEAD"), "ref");
		const remote = new Map([
			["original_ill/ill/A.png", "aaaa"],
			["original_ill/illLow/A.png", "newer"],
			["original_ill/ill/IN/H.png", "hh"],
			["original_ill/levels.json", "{}"],
		]);
		const fetched: string[] = [];
		const result = await mirrorJackets(dest, "original_ill", {
			list: async (prefix) =>
				[...remote]
					.filter(([k]) => k.startsWith(prefix))
					.map(([key, body]) => ({ key, size: body.length, etag: "e" })),
			download: async (item) => {
				fetched.push(item.key);
				return Buffer.from(remote.get(item.key) ?? "");
			},
			minFiles: 1,
		});
		assert.deepEqual(fetched.sort(), [
			"original_ill/ill/IN/H.png",
			"original_ill/illLow/A.png",
			"original_ill/levels.json",
		]);
		assert.equal(result.kept, 1);
		assert.equal(result.downloaded, 3);
		assert.equal(result.removed, 1);
		assert.equal(readFileSync(join(dest, "illLow", "A.png"), "utf8"), "newer");
		assert.equal(readFileSync(join(dest, "ill", "IN", "H.png"), "utf8"), "hh");
		assert.equal(existsSync(join(dest, ".git")), false);
		assert.equal(existsSync(join(dest, "chartimg")), false);
	} finally {
		rmSync(dest, { recursive: true, force: true });
	}
});

test("a download of the wrong size is reported and not written", async () => {
	const dest = mkdtempSync(join(tmpdir(), "ill-mirror-"));
	try {
		const result = await mirrorJackets(dest, "original_ill", {
			list: async () => [
				{ key: "original_ill/ill/A.png", size: 10, etag: "e" },
			],
			download: async () => Buffer.from("short"),
			minFiles: 1,
		});
		assert.deepEqual(result.failed, ["original_ill/ill/A.png"]);
		assert.equal(existsSync(join(dest, "ill", "A.png")), false);
	} finally {
		rmSync(dest, { recursive: true, force: true });
	}
});

test("a near-empty listing is refused before anything is deleted", async () => {
	const dest = mkdtempSync(join(tmpdir(), "ill-mirror-"));
	try {
		writeFileSync(join(dest, "keep.png"), "x");
		await assert.rejects(
			mirrorJackets(dest, "original_ill", {
				list: async () => [],
				download: async () => undefined,
			}),
			/refusing/,
		);
		assert.equal(existsSync(join(dest, "keep.png")), true);
	} finally {
		rmSync(dest, { recursive: true, force: true });
	}
});
