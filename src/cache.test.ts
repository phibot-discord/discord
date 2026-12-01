import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import {
	type CardSlot,
	cardR2Keys,
	readCachedPng,
	resetCardCacheForTest,
	writeCachedPng,
} from "./cache.ts";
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
			format: "jpeg" as const,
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
			format: "jpeg" as const,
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

type Stored = { body: Buffer; type: string; disposition: string };

async function withObjectBucket(
	run: (bucket: {
		objects: Map<string, Stored>;
		seen: string[];
	}) => Promise<void>,
) {
	const objects = new Map<string, Stored>();
	const seen: string[] = [];
	const server = createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on("data", (chunk: Buffer) => chunks.push(chunk));
		req.on("end", () => {
			const url = new URL(req.url ?? "", "http://r2.test");
			const key = decodeURIComponent(
				url.pathname.replace(/^\/phi-web-cache\/?/, ""),
			);
			if (req.method === "PUT") {
				seen.push(`PUT ${key}`);
				objects.set(key, {
					body: Buffer.concat(chunks),
					type: String(req.headers["content-type"] ?? ""),
					disposition: String(req.headers["content-disposition"] ?? ""),
				});
				res.end();
				return;
			}
			if (req.method === "DELETE") {
				seen.push(`DELETE ${key}`);
				objects.delete(key);
				res.statusCode = 204;
				res.end();
				return;
			}
			if (req.method === "GET" && url.searchParams.get("list-type") === "2") {
				seen.push("LIST");
				const prefix = url.searchParams.get("prefix") ?? "";
				const items = [...objects]
					.filter(([k]) => k.startsWith(prefix))
					.map(
						([k, o]) =>
							`<Contents><Key>${k}</Key><ETag>&quot;0123456789abcdef0123456789abcdef&quot;</ETag><Size>${o.body.length}</Size></Contents>`,
					)
					.join("");
				res.setHeader("content-type", "application/xml");
				res.end(
					`<ListBucketResult>${items}<IsTruncated>false</IsTruncated></ListBucketResult>`,
				);
				return;
			}
			const hit = req.method === "GET" ? objects.get(key) : undefined;
			if (hit) {
				res.end(hit.body);
				return;
			}
			res.statusCode = 404;
			res.end();
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as { port: number };
	const env = { ...process.env };
	process.env.CLOUDFLARE_R2_S3_ENDPOINT = `http://127.0.0.1:${port}`;
	process.env.CLOUDFLARE_R2_ACCESS_KEY_ID = "test-key-id";
	process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY = "test-secret";
	try {
		await run({ objects, seen });
	} finally {
		process.env = env;
		resetCardCacheForTest();
		server.closeAllConnections();
		server.close();
	}
}

function slots(userId: string, version = "rev1|0|v59") {
	const base = { userId, kind: "b30", version };
	return {
		display: { ...base, variant: "en|webp80", format: "webp" } as CardSlot,
		download: { ...base, variant: "en|jpeg95", format: "jpeg" } as CardSlot,
		other: { ...base, variant: "zh|jpeg95", format: "jpeg" } as CardSlot,
	};
}

test("the posted JPEG and the site's WebP go up in one job with honest types, then one sweep keeps every current file", async () => {
	resetCardCacheForTest();
	await withObjectBucket(async ({ objects, seen }) => {
		const at = slots("u-two");
		const old = slots("u-two", "rev0|0|v59");
		const kept = cardR2Keys(at.other).key;
		const stale = cardR2Keys(old.download).key;
		for (const k of [kept, stale]) {
			objects.set(k, {
				body: Buffer.from("earlier"),
				type: "image/jpeg",
				disposition: "",
			});
		}
		const posted = Buffer.from("jpeg-bytes");
		const shown = Buffer.from("webp-bytes");
		await writeCachedPng(host, "phi:webCard:png:b30:u-two:dl", posted, {
			slot: at.download,
			display: {
				key: "phi:webCard:png:b30:u-two:show",
				bytes: shown,
				slot: at.display,
			},
		});
		await until(seen, () => seen.some((s) => s.startsWith("DELETE")));
		const jpg = cardR2Keys(at.download).key;
		const webp = cardR2Keys(at.display).key;
		assert.deepEqual(
			seen.slice(0, 2).sort(),
			[`PUT ${jpg}`, `PUT ${webp}`].sort(),
		);
		assert.deepEqual(seen.slice(2), ["LIST", `DELETE ${stale}`]);
		assert.deepEqual(objects.get(jpg), {
			body: posted,
			type: "image/jpeg",
			disposition: 'attachment; filename="b30.jpg"',
		});
		assert.deepEqual(objects.get(webp), {
			body: shown,
			type: "image/webp",
			disposition: 'attachment; filename="b30.webp"',
		});
		assert.ok(objects.has(kept));
		assert.deepEqual(
			await readCachedPng(host, "phi:webCard:png:b30:u-two:dl", {
				slot: at.download,
			}),
			{ bytes: posted, store: "mem" },
		);
		assert.equal(
			await readCachedPng(host, "phi:webCard:png:b30:u-two:show", {
				durable: false,
			}),
			undefined,
		);
		resetCardCacheForTest();
		assert.deepEqual(
			await readCachedPng(host, "phi:webCard:png:b30:u-two:dl", {
				slot: at.download,
			}),
			{ bytes: posted, store: "r2" },
		);
	});
});

test("without the card bucket, KV holds only the posted JPEG", async () => {
	resetCardCacheForTest();
	const sets: { key: string; value: unknown }[] = [];
	const kv = new Map<string, string>();
	const store = {
		get: async (key: string) => kv.get(key) ?? null,
		set: async (key: string, value: unknown) => {
			sets.push({ key, value });
			kv.set(key, String(value));
			return "OK";
		},
	} as unknown as KvStore;
	const at = slots("u-kv");
	const posted = Buffer.from("jpeg-bytes");
	await writeCachedPng({ store }, "phi:webCard:png:b30:u-kv:dl", posted, {
		slot: at.download,
		display: {
			key: "phi:webCard:png:b30:u-kv:show",
			bytes: Buffer.from("webp-bytes"),
			slot: at.display,
		},
	});
	await until([], () => sets.length > 0);
	await new Promise((r) => setTimeout(r, 20));
	assert.deepEqual(sets, [
		{
			key: "phi:webCard:png:b30:u-kv:dl",
			value: posted.toString("base64"),
		},
	]);
	resetCardCacheForTest();
	assert.deepEqual(
		await readCachedPng({ store }, "phi:webCard:png:b30:u-kv:dl", {
			slot: at.download,
		}),
		{ bytes: posted, store: "kv" },
	);
});
