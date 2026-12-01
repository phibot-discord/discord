import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { readCachedPng, resetCardCacheForTest } from "../../../src/cache.ts";
import { CARD_DISPLAY } from "../../../src/card-image-cache.ts";
import type { KvStore } from "../../../src/kv.ts";
import type {
	Context,
	RenderedImage,
	RenderOptions,
	ReplyPayload,
} from "../../../src/sdk/index.ts";
import type { UserNotes } from "./notes.ts";
import type { PhiRuntime } from "./runtime.ts";
import type { Save } from "./save.ts";
import { POSTED_IMAGE, sendCard } from "./send-card.ts";

const KEYS = {
	display:
		"cards/u-flow/b30/24ea31cb0d21a744-6dda9ea8ca52046ba2bbf53c673c5991.webp",
	posted:
		"cards/u-flow/b30/24ea31cb0d21a744-3b7fcc646457d7eca6b6a4f918ca4ba2.jpg",
	displayMem: "phi:webCard:png:b30:u-flow:6dda9ea8ca52046ba2bbf53c",
	postedMem: "phi:webCard:png:b30:u-flow:3b7fcc646457d7eca6b6a4f9",
};
const STALE = "cards/u-flow/b30/0000000000000000-old.jpg";
const JPEG = Buffer.from("jpeg-bytes");
const WEBP = Buffer.from("webp-bytes");

const rows = Array.from({ length: 33 }, (_, i) => ({
	id: `c${i}`,
	rank: "IN",
	rks: 16 - i / 20,
}));

const save = {
	saveInfo: {
		gameFile: { url: "https://saves.example/rev1" },
		modifiedAt: { iso: "2026-10-01T00:00:00.000Z" },
		summary: {
			challengeModeRank: 312,
			rankingScore: 16.1,
			updatedAt: "2026-10-01T00:00:00.000Z",
		},
		PlayerId: "Tester",
	},
	gameuser: { avatar: "Introduction", selfIntro: "", background: "" },
	gameProgress: { money: [0, 0, 0, 0, 0] },
	gameRecord: {},
	getB19() {
		return {
			phi: rows.slice(0, 3),
			b19_list: rows.slice(3),
			com_rks: 16,
			pushRks: 16.0412,
		};
	},
	async getBestWithLimit() {
		return { phi: rows.slice(0, 3), b19_list: rows.slice(3), pushRks: 16.0412 };
	},
	async getStats() {
		return [];
	},
} as unknown as Save;

const rt = {
	getInfo: {
		resources: "/nonexistent-phi-resources",
		idgetavatar: (a: unknown) => String(a),
		ori_info: {},
	},
	fCompute: {
		convertRichText: (s: unknown) => String(s ?? ""),
		formatDate: () => "2026/10/01",
		getBackground: async () => "",
		comJust1Good: () => true,
	},
} as unknown as PhiRuntime;

const notes = {
	sign_in: "",
	sign_history: [],
	task_time: "",
	task: [],
	theme: "default",
	noticeCode: 0,
	b30AvgKind: "none",
	b30AvgColor: "blue",
	allowApiUsage: true,
	showB30Analysis: true,
	showTagAnalysis: false,
	showRecordStats: true,
} as UserNotes;

function fakeCtx(userId: string, image: () => RenderedImage) {
	const kv = new Map<string, string>();
	const store = {
		get: async (key: string) => kv.get(key) ?? null,
		set: async (key: string, value: unknown) => {
			kv.set(key, String(value));
			return "OK";
		},
	} as unknown as KvStore;
	const db = new Map<string, string>();
	const renders: (RenderOptions | undefined)[] = [];
	const replies: ReplyPayload[] = [];
	const ctx = {
		userId,
		locale: "en",
		isOwner: false,
		isAdmin: false,
		db: {
			get: async (key: string) => db.get(key),
			set: async (key: string, value: string) => {
				db.set(key, value);
			},
			del: async () => {},
			keys: async () => [],
			ping: async () => "ok",
			close: async () => {},
		},
		reply: async (payload: ReplyPayload | string) => {
			replies.push(
				typeof payload === "string" ? { content: payload } : payload,
			);
		},
		render: async (
			_id: string,
			_data?: Record<string, unknown>,
			opts?: RenderOptions,
		) => {
			renders.push(opts);
			return image();
		},
		service: (name: string) =>
			name === "kv"
				? store
				: name === "phi.catalog"
					? { randomIll: () => "", ill: () => undefined }
					: undefined,
	} as unknown as Context;
	return { ctx, kv, renders, replies };
}

function painted(over: Partial<RenderedImage> = {}): RenderedImage {
	return {
		bytes: JPEG,
		mime: "image/jpeg",
		ext: "jpg",
		width: 1200,
		height: 3000,
		alternates: [{ bytes: WEBP, mime: "image/webp", ext: "webp" }],
		...over,
	};
}

function posted(replies: ReplyPayload[]) {
	return replies.map((r) =>
		r.files?.map((f) => [f.name, Buffer.from(f.data).toString()]),
	);
}

type Stored = { body: Buffer; type: string };

async function withBucket(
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
				const items = [...objects.keys()]
					.filter((k) => k.startsWith(prefix))
					.map(
						(k) =>
							`<Contents><Key>${k}</Key><ETag>&quot;0123456789abcdef0123456789abcdef&quot;</ETag><Size>1</Size></Contents>`,
					)
					.join("");
				res.setHeader("content-type", "application/xml");
				res.end(
					`<ListBucketResult>${items}<IsTruncated>false</IsTruncated></ListBucketResult>`,
				);
				return;
			}
			seen.push(`GET ${key}`);
			const hit = objects.get(key);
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
	resetCardCacheForTest();
	try {
		await run({ objects, seen });
	} finally {
		process.env = env;
		resetCardCacheForTest();
		server.closeAllConnections();
		server.close();
	}
}

async function until(done: () => boolean) {
	const started = Date.now();
	while (!done()) {
		if (Date.now() - started > 2_000) assert.fail("timed out");
		await new Promise((r) => setTimeout(r, 5));
	}
}

test("a miss renders once for both encodings, posts the JPEG under its own key, and writes the WebP where the site looks", async () => {
	await withBucket(async ({ objects, seen }) => {
		objects.set(STALE, { body: Buffer.from("old"), type: "image/jpeg" });
		objects.set(KEYS.display, {
			body: Buffer.from("site-webp"),
			type: "image/webp",
		});
		const { ctx, renders, replies } = fakeCtx("u-flow", () => painted());
		const stored = { ...notes, cardQuality: "high" } as UserNotes;
		await sendCard(ctx, "b30", { got: { rt, save }, notes: stored });
		assert.equal(seen[0], `GET ${KEYS.posted}`);
		assert.equal(seen.includes(`GET ${KEYS.display}`), false);
		assert.equal(renders.length, 1);
		assert.equal(renders[0]?.paintQuality, undefined);
		assert.deepEqual(renders[0]?.encoding, POSTED_IMAGE);
		assert.deepEqual(renders[0]?.alternates, [CARD_DISPLAY]);
		assert.deepEqual(posted(replies), [[["b30.jpg", "jpeg-bytes"]]]);
		await until(() => seen.includes(`DELETE ${STALE}`));
		assert.deepEqual(objects.get(KEYS.posted), {
			body: JPEG,
			type: "image/jpeg",
		});
		assert.deepEqual(objects.get(KEYS.display), {
			body: WEBP,
			type: "image/webp",
		});
		assert.equal(seen.filter((s) => s === "LIST").length, 1);
		assert.deepEqual(
			await readCachedPng({ store: {} as KvStore }, KEYS.postedMem, {
				durable: false,
			}),
			{ bytes: JPEG, store: "mem" },
		);
		assert.equal(
			await readCachedPng({ store: {} as KvStore }, KEYS.displayMem, {
				durable: false,
			}),
			undefined,
		);
		await sendCard(ctx, "b30", { got: { rt, save }, notes });
		resetCardCacheForTest();
		await sendCard(ctx, "b30", { got: { rt, save }, notes });
		assert.equal(renders.length, 1);
		assert.deepEqual(posted(replies), [
			[["b30.jpg", "jpeg-bytes"]],
			[["b30.jpg", "jpeg-bytes"]],
			[["b30.jpg", "jpeg-bytes"]],
		]);
	});
});

test("without R2 the posted JPEG stays in memory only, and a partial card is never kept", async () => {
	resetCardCacheForTest();
	const whole = fakeCtx("u-mem", () => painted());
	await sendCard(whole.ctx, "b30", { got: { rt, save }, notes });
	await sendCard(whole.ctx, "b30", { got: { rt, save }, notes });
	assert.equal(whole.renders.length, 1);
	assert.deepEqual(posted(whole.replies), [
		[["b30.jpg", "jpeg-bytes"]],
		[["b30.jpg", "jpeg-bytes"]],
	]);
	await new Promise((r) => setTimeout(r, 20));
	assert.deepEqual(
		[...whole.kv.keys()].filter((k) => k.includes("webCard")),
		[],
	);
	const holed = fakeCtx("u-partial", () =>
		painted({ missingImages: ["jacket.png"] }),
	);
	await sendCard(holed.ctx, "b30", { got: { rt, save }, notes });
	await sendCard(holed.ctx, "b30", { got: { rt, save }, notes });
	assert.equal(holed.renders.length, 2);
	assert.equal(holed.kv.size, 0);
	resetCardCacheForTest();
});
