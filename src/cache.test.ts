import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { writeCachedPng } from "./cache.ts";
import type { KvStore } from "./kv.ts";

const STALE = "cards/u1/b30/0000000000000000-old.jpg";
const LISTING = `<ListBucketResult><Contents><Key>${STALE}</Key><ETag>&quot;e&quot;</ETag><Size>1</Size></Contents><IsTruncated>false</IsTruncated></ListBucketResult>`;
const host = { store: {} as KvStore };
const jpeg = Buffer.from("jpeg");

function count(seen: string[], what: string) {
	return seen.filter((s) => s === what).length;
}

async function until(seen: string[], done: () => boolean) {
	const started = Date.now();
	while (!done()) {
		if (Date.now() - started > 2_000) {
			assert.fail(`timed out, requests: ${seen.join(", ")}`);
		}
		await new Promise((r) => setTimeout(r, 5));
	}
}

async function withCardBucket(
	listFailures: number,
	run: (seen: string[]) => Promise<void>,
) {
	const seen: string[] = [];
	let failures = listFailures;
	const server = createServer((req, res) => {
		req.resume();
		const url = req.url ?? "";
		if (
			req.method === "PUT" &&
			url.startsWith("/phi-web-cache/cards/u1/b30/")
		) {
			seen.push("PUT");
			res.end();
			return;
		}
		if (req.method === "GET" && url.startsWith("/phi-web-cache?list-type=2")) {
			seen.push("LIST");
			if (failures > 0) {
				failures -= 1;
				res.statusCode = 403;
				res.end();
				return;
			}
			res.setHeader("content-type", "application/xml");
			res.end(LISTING);
			return;
		}
		if (req.method === "DELETE" && url === `/phi-web-cache/${STALE}`) {
			seen.push("DELETE");
			res.statusCode = 204;
			res.end();
			return;
		}
		seen.push(`unexpected ${req.method} ${url}`);
		res.statusCode = 400;
		res.end();
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as { port: number };
	const env = { ...process.env };
	delete process.env.CLOUDFLARE_API_TOKEN;
	delete process.env.CLOUDFLARE_ACCOUNT_ID;
	delete process.env.CLOUDFLARE_R2_PUBLIC_BASE;
	process.env.CLOUDFLARE_R2_S3_ENDPOINT = `http://127.0.0.1:${port}`;
	process.env.CLOUDFLARE_R2_ACCESS_KEY_ID = "test-key-id";
	process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY = "test-secret";
	try {
		await run(seen);
	} finally {
		process.env = env;
		server.closeAllConnections();
		server.close();
	}
}

test("a card folder is listed once per version, and again when the version changes", async () => {
	await withCardBucket(0, async (seen) => {
		const slot = {
			userId: "u1",
			kind: "b30",
			version: "rev1|0|vt",
			variant: "zh",
		};
		await writeCachedPng(host, "k1", jpeg, { slot });
		await until(seen, () => count(seen, "DELETE") === 1);
		await writeCachedPng(host, "k2", jpeg, {
			slot: { ...slot, variant: "en" },
		});
		await until(seen, () => count(seen, "PUT") === 2);
		await new Promise((r) => setTimeout(r, 50));
		assert.deepEqual(seen, ["PUT", "LIST", "DELETE", "PUT"]);
		await writeCachedPng(host, "k3", jpeg, {
			slot: { ...slot, version: "rev2|0|vt" },
		});
		await until(seen, () => count(seen, "DELETE") === 2);
		assert.deepEqual(seen, [
			"PUT",
			"LIST",
			"DELETE",
			"PUT",
			"PUT",
			"LIST",
			"DELETE",
		]);
	});
});

test("a failed listing is tried again by the next card write", async () => {
	await withCardBucket(1, async (seen) => {
		const slot = {
			userId: "u1",
			kind: "b30",
			version: "rev3|0|vt",
			variant: "zh",
		};
		await writeCachedPng(host, "k4", jpeg, { slot });
		await until(seen, () => count(seen, "LIST") === 1);
		await writeCachedPng(host, "k5", jpeg, {
			slot: { ...slot, variant: "en" },
		});
		await until(seen, () => count(seen, "DELETE") === 1);
		assert.deepEqual(seen, ["PUT", "LIST", "PUT", "LIST", "DELETE"]);
	});
});
