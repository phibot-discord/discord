import assert from "node:assert/strict";
import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { Renderer } from "@takumi-rs/core";
import sharp from "sharp";
import { renderLock } from "../render-lock.ts";
import { MEASURE_SLACK_PX, RenderEngine } from "./engine.ts";
import { fitPaint, PIXEL_RATIO } from "./paint-budget.ts";
import { clearRemoteImageCache, remoteImageBytes } from "./remote-images.ts";

test("html cards rasterize at 2x while keeping CSS layout size", async () => {
	const warns: string[] = [];
	const origWarn = console.warn;
	console.warn = (...args: unknown[]) => {
		warns.push(args.map(String).join(" "));
		origWarn.apply(console, args);
	};
	try {
		const engine = new RenderEngine();
		await engine.init();
		const img = await engine.renderHtml(
			`<!DOCTYPE html><html><body style="margin:0"><div style="width:100%;height:80px;background:#ff0000"></div></body></html>`,
			{ width: 400, height: 80, format: "png", id: "dpr-smoke" },
		);
		const painted = await sharp(img.bytes).raw().ensureAlpha().toBuffer({
			resolveWithObject: true,
		});
		assert.equal(img.width, 400);
		assert.equal(img.height, 80);
		assert.equal(painted.info.width, 800);
		assert.equal(painted.info.height, 160);
		const at = (x: number, y: number) => {
			const i = (y * painted.info.width + x) * 4;
			return [
				painted.data[i] ?? 0,
				painted.data[i + 1] ?? 0,
				painted.data[i + 2] ?? 0,
			];
		};
		assert.deepEqual(at(10, 10), [255, 0, 0]);
		assert.deepEqual(at(410, 10), [255, 0, 0]);
		assert.deepEqual(at(790, 10), [255, 0, 0]);
		assert.equal(
			warns.filter((w) => /stylesheets/i.test(w)).length,
			0,
			warns.join("\n"),
		);
		await engine.close();
	} finally {
		console.warn = origWarn;
	}
});

test("one raster gives the WebP display and the JPEG download at the same pixel size", async () => {
	const engine = new RenderEngine();
	await engine.init();
	const img = await engine.renderHtml(
		`<!DOCTYPE html><html><body style="margin:0"><div style="width:100%;height:120px;background:#3060c0"></div></body></html>`,
		{
			width: 300,
			height: 120,
			format: "webp",
			quality: 75,
			effort: 2,
			alternates: [{ format: "jpeg", quality: 95 }],
			id: "two-encodings",
		},
	);
	assert.equal(img.mime, "image/webp");
	assert.equal(img.ext, "webp");
	assert.equal(img.alternates?.length, 1);
	const jpeg = img.alternates?.[0];
	assert.equal(jpeg?.mime, "image/jpeg");
	assert.equal(jpeg?.ext, "jpg");
	const shown = await sharp(img.bytes).metadata();
	const saved = await sharp(jpeg?.bytes).metadata();
	assert.equal(shown.format, "webp");
	assert.equal(saved.format, "jpeg");
	assert.equal(shown.width, 600);
	assert.equal(shown.height, 240);
	assert.equal(saved.width, shown.width);
	assert.equal(saved.height, shown.height);
	const plain = await engine.renderHtml("<div></div>", {
		width: 10,
		height: 10,
		format: "png",
	});
	assert.equal(plain.alternates, undefined);
	const def = {
		id: "two-encodings-tpl",
		width: 20,
		height: 10,
		format: "jpeg" as const,
		quality: 90,
		html: () => "<div></div>",
	};
	const helpers = { compileArt: () => "", resources: process.cwd() };
	const asked = await engine.renderTemplate(def, {}, helpers, {
		encoding: { format: "webp", quality: 75, effort: 2 },
		alternates: [{ format: "jpeg", quality: 95 }],
	});
	assert.equal(asked.mime, "image/webp");
	assert.equal(asked.alternates?.[0]?.mime, "image/jpeg");
	const own = await engine.renderTemplate(def, {}, helpers);
	assert.equal(own.mime, "image/jpeg");
	assert.equal(own.alternates, undefined);
	await engine.close();
});

test("over-budget paint keeps the right and bottom edges", async () => {
	const engine = new RenderEngine();
	await engine.init();
	const cssW = 1200;
	const cssH = 4000;
	const img = await engine.renderHtml(
		`<!DOCTYPE html><html><body style="margin:0"><div style="position:relative;width:100%;height:4000px;background:#00ff00"><div style="position:absolute;right:0;bottom:0;width:24px;height:24px;background:#ff0000"></div></div></body></html>`,
		{ width: cssW, height: cssH, format: "png", id: "crop-smoke" },
	);
	const painted = await sharp(img.bytes).raw().ensureAlpha().toBuffer({
		resolveWithObject: true,
	});
	const paint = fitPaint(cssW, cssH);
	assert.ok(paint.ratio < PIXEL_RATIO);
	assert.equal(paint.ratio, 1);
	assert.equal(painted.info.width, 1200);
	assert.equal(painted.info.height, 4000);
	const at = (x: number, y: number) => {
		const i = (y * painted.info.width + x) * 4;
		return [
			painted.data[i] ?? 0,
			painted.data[i + 1] ?? 0,
			painted.data[i + 2] ?? 0,
		];
	};
	assert.deepEqual(at(10, 10), [0, 255, 0]);
	assert.deepEqual(
		at(painted.info.width - 6, painted.info.height - 6),
		[255, 0, 0],
	);
	await engine.close();
});

test("high-quality over-budget paint fills the cap and keeps the edges", async () => {
	const engine = new RenderEngine();
	await engine.init();
	const cssW = 1200;
	const cssH = 4000;
	const img = await engine.renderHtml(
		`<!DOCTYPE html><html><body style="margin:0"><div style="position:relative;width:100%;height:4000px;background:#00ff00"><div style="position:absolute;right:0;bottom:0;width:24px;height:24px;background:#ff0000"></div></div></body></html>`,
		{
			width: cssW,
			height: cssH,
			format: "png",
			id: "crop-high",
			paintQuality: "high",
		},
	);
	const painted = await sharp(img.bytes).raw().ensureAlpha().toBuffer({
		resolveWithObject: true,
	});
	const paint = fitPaint(cssW, cssH, PIXEL_RATIO, "high");
	assert.ok(paint.ratio > 1);
	assert.ok(paint.ratio < PIXEL_RATIO);
	assert.equal(painted.info.width, paint.width);
	assert.equal(painted.info.height, paint.height);
	const at = (x: number, y: number) => {
		const i = (y * painted.info.width + x) * 4;
		return [
			painted.data[i] ?? 0,
			painted.data[i + 1] ?? 0,
			painted.data[i + 2] ?? 0,
		];
	};
	assert.deepEqual(at(10, 10), [0, 255, 0]);
	assert.deepEqual(
		at(painted.info.width - 6, painted.info.height - 6),
		[255, 0, 0],
	);
	await engine.close();
});

function painted(bytes: Buffer) {
	return sharp(bytes)
		.raw()
		.ensureAlpha()
		.toBuffer({ resolveWithObject: true })
		.then(({ data, info }) => ({
			info,
			at: (x: number, y: number) => {
				const i = (y * info.width + x) * 4;
				return [data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0];
			},
		}));
}

async function waitUntil(done: () => boolean, what: string, limitMs = 2_000) {
	const until = performance.now() + limitMs;
	while (!done()) {
		if (performance.now() > until)
			assert.fail(`gave up after ${limitMs} ms waiting for ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
}

test("measured cards paint the bottom rows with the body background", async () => {
	const engine = new RenderEngine();
	const img = await engine.renderHtml(
		`<!DOCTYPE html><html><body style="margin:0;background:#123456;padding-bottom:40px"><div style="height:100px;background:#00ff00"></div></body></html>`,
		{ width: 200, format: "png", id: "strip-body" },
	);
	assert.equal(img.height, 100 + 40 + MEASURE_SLACK_PX);
	const px = await painted(img.bytes);
	assert.equal(px.info.height, img.height * 2);
	const last = px.info.height - 1;
	assert.deepEqual(px.at(10, 10), [0, 255, 0]);
	assert.deepEqual(px.at(390, 190), [0, 255, 0]);
	for (const x of [0, 200, 399])
		assert.deepEqual(px.at(x, last), [0x12, 0x34, 0x56]);
	assert.deepEqual(px.at(399, 250), [0x12, 0x34, 0x56]);
	await engine.close();
});

test("an absolute card background stretches to the last device row", async () => {
	const engine = new RenderEngine();
	const img = await engine.renderHtml(
		`<!DOCTYPE html><html><body style="margin:0;background:#000080;padding-bottom:40px"><div class="background" style="position:absolute;top:0;left:0;right:0;bottom:0;background:#ff0000"></div><div style="position:relative;height:100px"></div></body></html>`,
		{ width: 200, format: "png", id: "strip-classic" },
	);
	const px = await painted(img.bytes);
	const last = px.info.height - 1;
	assert.deepEqual(px.at(10, 10), [255, 0, 0]);
	assert.deepEqual(px.at(10, last), [255, 0, 0]);
	assert.deepEqual(px.at(399, last), [255, 0, 0]);
	await engine.close();
});

test("a centred flex body keeps the card at the left edge", async () => {
	const engine = new RenderEngine();
	const img = await engine.renderHtml(
		`<!DOCTYPE html><html><body style="margin:0;display:flex;flex-direction:column;align-items:center;background:#000080"><div style="width:200px;height:50px;background:#00ff00"></div></body></html>`,
		{ width: 200, format: "png", id: "strip-flex" },
	);
	const px = await painted(img.bytes);
	assert.deepEqual(px.at(2, 2), [0, 255, 0]);
	assert.deepEqual(px.at(397, 2), [0, 255, 0]);
	assert.deepEqual(px.at(200, px.info.height - 1), [0, 0, 128]);
	await engine.close();
});

test("images are decoded at the device size, not stretched from the layout size", async () => {
	const stripes = Buffer.alloc(8 * 8 * 4);
	for (let i = 0; i < 64; i++)
		stripes.set(i % 2 === 0 ? [255, 0, 0, 255] : [0, 0, 255, 255], i * 4);
	const png = await sharp(stripes, {
		raw: { width: 8, height: 8, channels: 4 },
	})
		.png()
		.toBuffer();
	const engine = new RenderEngine();
	const img = await engine.renderHtml(
		`<html><body style="margin:0"><img src="data:image/png;base64,${png.toString("base64")}" style="display:block;width:4px;height:4px"></body></html>`,
		{ width: 4, height: 4, format: "png" },
	);
	const px = await painted(img.bytes);
	assert.equal(px.info.width, 8);
	for (let x = 0; x < 8; x++)
		assert.deepEqual(px.at(x, 4), x % 2 === 0 ? [255, 0, 0] : [0, 0, 255]);
	await engine.close();
});

test("a card background behind its content stays above the body background", async () => {
	const engine = new RenderEngine();
	const img = await engine.renderHtml(
		`<!DOCTYPE html><html><body style="margin:0;background:#000080"><div style="position:absolute;z-index:-1;top:0;left:0;right:0;bottom:0;background:#ff0000"></div><div style="height:50px"></div></body></html>`,
		{ width: 100, height: 50, format: "png" },
	);
	const px = await painted(img.bytes);
	assert.deepEqual(px.at(100, 50), [255, 0, 0]);
	await engine.close();
});

test("a card too tall for 2x is measured again at the ratio it paints at", async () => {
	const orig = Renderer.prototype.measure;
	const ratios: unknown[] = [];
	Renderer.prototype.measure = function (
		this: Renderer,
		...args: Parameters<typeof orig>
	) {
		ratios.push(args[1]?.devicePixelRatio);
		return orig.apply(this, args);
	} as typeof orig;
	try {
		const engine = new RenderEngine();
		const img = await engine.renderHtml(
			`<html><body style="margin:0"><div style="height:9000px;background:#00ff00"></div></body></html>`,
			{ width: 1200, format: "png" },
		);
		assert.deepEqual(ratios, [PIXEL_RATIO, 1]);
		assert.equal(img.height, 9000 + MEASURE_SLACK_PX);
		const px = await painted(img.bytes);
		assert.equal(px.info.width, 1200);
		assert.equal(px.info.height, img.height);
		assert.deepEqual(px.at(1199, 8999), [0, 255, 0]);
		await engine.close();
	} finally {
		Renderer.prototype.measure = orig;
	}
});

test("an aborted render rejects and leaves the raster lock free", async () => {
	const engine = new RenderEngine();
	const ac = new AbortController();
	ac.abort(new Error("card timed out"));
	await assert.rejects(
		engine.renderHtml(`<html><body><div>x</div></body></html>`, {
			width: 100,
			height: 100,
			signal: ac.signal,
		}),
		/card timed out/,
	);
	let release!: () => void;
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	const slots = [renderLock.run(() => held), renderLock.run(() => held)];
	const queued = new AbortController();
	const waiting = engine.renderHtml(`<html><body><div>x</div></body></html>`, {
		width: 100,
		height: 100,
		signal: queued.signal,
	});
	await waitUntil(
		() => renderLock.queued === 1,
		"the render to queue for the raster lock",
	);
	assert.equal(renderLock.queued, 1);
	queued.abort(new Error("queued render timed out"));
	await assert.rejects(waiting, /queued render timed out/);
	assert.equal(renderLock.queued, 0);
	release();
	await Promise.all(slots);
	assert.equal(renderLock.busy, 0);
	await engine.close();
});

const GRIN =
	"https://cdn.jsdelivr.net/gh/googlefonts/noto-emoji@v2.051/svg/emoji_u1f600.svg";

test("emoji paint from the prefetched image and never fail the render", async () => {
	const engine = new RenderEngine();
	const html = `<html><body style="margin:0;background:#ffffff"><p style="margin:0;font-size:40px;line-height:40px">😀</p></body></html>`;
	clearRemoteImageCache();
	await remoteImageBytes(GRIN, async () =>
		new TextEncoder().encode(
			`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#ff0000"/></svg>`,
		),
	);
	const shown = await painted(
		(await engine.renderHtml(html, { width: 100, height: 50, format: "png" }))
			.bytes,
	);
	assert.deepEqual(shown.at(20, 40), [255, 0, 0]);

	clearRemoteImageCache();
	await remoteImageBytes(GRIN, async () => undefined);
	const missing = await painted(
		(await engine.renderHtml(html, { width: 100, height: 50, format: "png" }))
			.bytes,
	);
	assert.deepEqual(missing.at(20, 40), [255, 255, 255]);
	clearRemoteImageCache();
	await engine.close();
});

test("an emoji served as an error page is dropped, not a failed render", async () => {
	const engine = new RenderEngine();
	const html = `<html><body style="margin:0;background:#ffffff"><p style="margin:0;font-size:40px;line-height:40px">😀</p></body></html>`;
	clearRemoteImageCache();
	await remoteImageBytes(GRIN, async () =>
		new TextEncoder().encode(
			"<!DOCTYPE html><html><body>Service Unavailable</body></html>",
		),
	);
	for (let i = 0; i < 2; i++) {
		const img = await engine.renderHtml(html, {
			width: 100,
			height: 50,
			format: "png",
		});
		assert.deepEqual((await painted(img.bytes)).at(20, 40), [255, 255, 255]);
	}
	clearRemoteImageCache();
	await engine.close();
});

test("an emoji Takumi cannot decode is dropped and not tried again", async () => {
	const engine = new RenderEngine();
	const html = `<html><body style="margin:0;background:#ffffff"><p style="margin:0;font-size:40px;line-height:40px">😀</p></body></html>`;
	clearRemoteImageCache();
	// Passes the byte sniff (a PNG signature) but is cut off; Takumi 2.19 skips malformed SVGs instead of failing
	await remoteImageBytes(
		GRIN,
		async () =>
			new Uint8Array([
				137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82,
			]),
	);
	for (const height of [50, undefined]) {
		const img = await engine.renderHtml(html, {
			width: 100,
			height,
			format: "png",
		});
		assert.deepEqual((await painted(img.bytes)).at(20, 40), [255, 255, 255]);
	}
	let refetched = 0;
	assert.equal(
		await remoteImageBytes(GRIN, async () => {
			refetched += 1;
			return undefined;
		}),
		undefined,
	);
	assert.equal(refetched, 0);
	clearRemoteImageCache();
	await engine.close();
});

test("fonts register once however many renders start together", async () => {
	const orig = Renderer.prototype.registerFont;
	let calls = 0;
	Renderer.prototype.registerFont = function (
		this: Renderer,
		...args: Parameters<typeof orig>
	) {
		calls += 1;
		return orig.apply(this, args);
	};
	try {
		const engine = new RenderEngine();
		const fontDir = join(process.cwd(), "phi-assets/html/common/font");
		engine.registerFont({
			name: "Aldrich",
			data: readFileSync(join(fontDir, "Aldrich-Regular.woff2")),
		});
		const html = `<html><body><p style="font-family:Aldrich">12</p></body></html>`;
		await Promise.all([
			engine.warmFonts(),
			engine.renderHtml(html, { width: 50, height: 20 }),
			engine.renderHtml(html, { width: 50, height: 20 }),
			engine.warmFonts(),
		]);
		assert.equal(calls, 1);
		engine.registerFont({
			name: "NOTO",
			data: readFileSync(join(fontDir, "NotoSans-Regular.woff2")),
		});
		await engine.renderHtml(html, { width: 50, height: 20 });
		await engine.warmFonts();
		assert.equal(calls, 2);
		await engine.close();
	} finally {
		Renderer.prototype.registerFont = orig;
	}
});

async function imageDir(t: TestContext) {
	const dir = mkdtempSync(join(tmpdir(), "phi-images-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	await sharp({
		create: {
			width: 8,
			height: 8,
			channels: 4,
			background: { r: 255, g: 0, b: 0, alpha: 1 },
		},
	})
		.png()
		.toFile(join(dir, "red.png"));
	return dir;
}

function imgTag(file: string, style = "display:block;width:100px;height:50px") {
	return `<img src="${pathToFileURL(file).href}" style="${style}">`;
}

test("a missing image file is reported and logged once, and the rest of the card still paints", async (t) => {
	const dir = await imageDir(t);
	const gone = join(dir, "gone.png");
	const warns: string[] = [];
	const origWarn = console.warn;
	console.warn = (...args: unknown[]) => {
		warns.push(args.map(String).join(" "));
	};
	try {
		const engine = new RenderEngine();
		const img = await engine.renderHtml(
			`<html><body style="margin:0;background:#ffffff">${imgTag(join(dir, "red.png"))}${imgTag(gone)}${imgTag(gone)}</body></html>`,
			{ width: 100, height: 150, format: "png", id: "missing-one" },
		);
		assert.deepEqual(img.missingImages, [gone]);
		const px = await painted(img.bytes);
		assert.deepEqual(px.at(20, 20), [255, 0, 0]);
		assert.deepEqual(px.at(20, 120), [255, 255, 255]);
		const lines = warns.filter((w) => w.includes("missing-one"));
		assert.equal(lines.length, 1);
		assert.match(lines[0] ?? "", /1 image\(s\) missing: gone\.png/);
		assert.doesNotMatch(lines[0] ?? "", /phi-images-/);
		await engine.close();
	} finally {
		console.warn = origWarn;
	}
});

test("a missing image in a stylesheet url() is reported too", async (t) => {
	const dir = await imageDir(t);
	const gone = join(dir, "bg-gone.png");
	const engine = new RenderEngine();
	const img = await engine.renderHtml(
		`<html><head><style>.bg { background-image: url("${pathToFileURL(gone).href}"); }</style></head><body style="margin:0"><div class="bg" style="width:100px;height:50px"></div></body></html>`,
		{ width: 100, height: 50, format: "png" },
	);
	assert.deepEqual(img.missingImages, [gone]);
	await engine.close();
});

test("an image path that exists but cannot be read is reported instead of failing the render", async (t) => {
	const dir = await imageDir(t);
	const unreadable = join(dir, "folder.png");
	mkdirSync(unreadable);
	const engine = new RenderEngine();
	const img = await engine.renderHtml(
		`<html><body style="margin:0">${imgTag(unreadable)}</body></html>`,
		{ width: 100, height: 50, format: "png" },
	);
	assert.deepEqual(img.missingImages, [unreadable]);
	await engine.close();
});

test("a render with every image present paints it, reports nothing missing and keeps its result shape", async (t) => {
	const dir = await imageDir(t);
	const engine = new RenderEngine();
	const img = await engine.renderHtml(
		`<html><body style="margin:0;background:#ffffff">${imgTag(join(dir, "red.png"))}</body></html>`,
		{ width: 100, height: 50, format: "png" },
	);
	assert.deepEqual(Object.keys(img), [
		"bytes",
		"mime",
		"ext",
		"width",
		"height",
		"timings",
	]);
	assert.deepEqual((await painted(img.bytes)).at(20, 20), [255, 0, 0]);
	await engine.close();
});

test("a height measured while an image was missing is not remembered", async (t) => {
	const dir = await imageDir(t);
	const late = join(dir, "late.png");
	const html = `<html><body style="margin:0;background:#ffffff">${imgTag(late, "display:block;width:100px")}<div style="height:100px;background:#00ff00"></div></body></html>`;
	const opts = { width: 100, format: "png" as const, heightKey: "late-image" };
	const engine = new RenderEngine();
	const first = await engine.renderHtml(html, opts);
	assert.deepEqual(first.missingImages, [late]);
	assert.equal(first.height, 100 + MEASURE_SLACK_PX);
	copyFileSync(join(dir, "red.png"), late);
	const second = await engine.renderHtml(html, opts);
	assert.equal(second.missingImages, undefined);
	assert.equal(second.timings?.heightCache, "miss");
	assert.equal(second.height, 200 + MEASURE_SLACK_PX);
	const third = await engine.renderHtml(html, opts);
	assert.equal(third.timings?.heightCache, "hit");
	assert.equal(third.height, second.height);
	await engine.close();
});

test("a template render passes the missing images on to its caller", async (t) => {
	const dir = await imageDir(t);
	const gone = join(dir, "gone.png");
	const engine = new RenderEngine();
	const img = await engine.renderTemplate(
		{
			id: "missing-template",
			width: 100,
			height: 50,
			format: "png",
			html: () => `<html><body style="margin:0">${imgTag(gone)}</body></html>`,
		},
		{},
		{ compileArt: () => "", resources: dir },
	);
	assert.deepEqual(img.missingImages, [gone]);
	assert.equal(typeof img.timings?.htmlMs, "number");
	await engine.close();
});

test("an image path the HTML escapes is found", async (t) => {
	const dir = await imageDir(t);
	const amp = join(dir, "a&b.png");
	copyFileSync(join(dir, "red.png"), amp);
	const tag = (src: string) =>
		`<img src="${src}" style="display:block;width:100px;height:50px">`;
	const engine = new RenderEngine();
	const img = await engine.renderHtml(
		`<html><body style="margin:0;background:#ffffff">${tag(amp.replaceAll("&", "&amp;"))}${tag(amp.replaceAll("&", "&#38;"))}</body></html>`,
		{ width: 100, height: 100, format: "png" },
	);
	assert.equal(img.missingImages, undefined);
	const px = await painted(img.bytes);
	assert.deepEqual(px.at(20, 20), [255, 0, 0]);
	assert.deepEqual(px.at(20, 120), [255, 0, 0]);
	await engine.close();
});
