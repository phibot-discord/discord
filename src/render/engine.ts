import { basename } from "node:path";
import {
	type ImageSource,
	type Node,
	Renderer,
	setGlyphCacheMaxBytes,
} from "@takumi-rs/core";
import sharp from "sharp";
import { fromHtml } from "takumi-js/helpers/html";
import { evictOldest } from "../../plugins/phi/lib/lru.ts";
import { logger } from "../logger.ts";
import { renderLock } from "../render-lock.ts";
import {
	type EncodedImage,
	type FontEntry,
	formatExt,
	formatMime,
	type RenderEncoding,
	type RenderedImage,
	type RenderFormat,
	type TemplateDefinition,
} from "../sdk/index.ts";
import {
	collectStylesheets,
	isJapaneseDocument,
	preferJapaneseFonts,
	stripScripts,
	stripUnsupportedCss,
} from "./css.ts";
import { PHI_FONT_FAMILIES } from "./fonts.ts";
import {
	type ImageAsset,
	readLocalImage,
	rewriteLocalUrls,
	safeDecodeFileUrl,
} from "./html.ts";
import {
	fitPaint,
	type PaintQuality,
	type PaintSize,
	PIXEL_RATIO,
} from "./paint-budget.ts";
import { fitPaintImages } from "./paint-images.ts";
import {
	dropRemoteImages,
	markRemoteImagesFailed,
	mayHaveEmoji,
	withRemoteImages,
} from "./remote-images.ts";

/** Two rasters in flight: 160 MB of decoded images, 32 MB of glyphs and a pixmap each; ~1 GB with the other caches */
const RENDERER_CACHE_BYTES = 160 * 1024 * 1024;
const GLYPH_CACHE_BYTES = 32 * 1024 * 1024;
setGlyphCacheMaxBytes(GLYPH_CACHE_BYTES);

const MEASURE_VIEWPORT_H = 16_000;
/** Slack added to a measured height for a random tip's extra line */
export const MEASURE_SLACK_PX = 24;
const heightCache = new Map<string, number>();
const HEIGHT_CACHE_MAX = 200;

/** Root wrapper and canvas filler; both passes style them, so they share one parsed tree */
function wrapPixelRoot(html: string, badge?: BadgeSide) {
	const root = `<div class="phi-pixel-fill"></div><div class="phi-pixel-root">`;
	const end = `${badge ? `<div class="phi-source-badge is-${badge}">PhiBot Save</div>` : ""}</div>`;
	if (/<body\b/i.test(html)) {
		const opened = html.replace(/<body\b([^>]*)>/i, `<body$1>${root}`);
		return /<\/body>/i.test(opened)
			? opened.replace(/<\/body>/i, `${end}</body>`)
			: `${opened}${end}`;
	}
	return `${root}${html}${end}`;
}

export type BadgeSide = "left" | "right";

const SOURCE_BADGE_CSS = `.phi-source-badge { position: absolute; top: 12px; z-index: 50; display: flex; align-items: center; justify-content: center; height: 24px; margin: 0; padding: 2px 11px 0; border: 1px solid rgba(255, 255, 255, 0.4); border-radius: 12px; background-color: rgba(8, 12, 22, 0.72); color: #ffffff; font-family: Aldrich, NotoSansSC, sans-serif; font-size: 13px; line-height: 1; letter-spacing: 0.04em; white-space: nowrap; } .phi-source-badge.is-right { right: 12px; } .phi-source-badge.is-left { left: 12px; }`;

function rootBoxCss(cssWidth: number) {
	return `html, body { position: relative !important; width: ${cssWidth}px !important; height: auto !important; min-height: min-content !important; overflow: visible !important; transform: none !important; }`;
}

function measureRootCss(cssWidth: number) {
	return `.phi-pixel-fill { display: none !important; }
.phi-pixel-root { position: relative !important; z-index: 0 !important; width: ${cssWidth}px !important; overflow: visible !important; }`;
}

/** Fill every device pixel: a filler behind the root, and a min-height so `.background` covers the card */
function paintRootCss(cssWidth: number, paint: PaintSize) {
	const fill = Math.ceil(paint.width / paint.ratio);
	const cover = Math.ceil(paint.height / paint.ratio);
	return `.phi-pixel-fill { display: block !important; position: absolute !important; left: 0 !important; top: 0 !important; width: ${fill}px !important; height: ${cover}px !important; margin: 0 !important; background: inherit !important; }
.phi-pixel-root { position: relative !important; z-index: 0 !important; width: ${cssWidth}px !important; min-height: ${cover}px !important; overflow: visible !important; }`;
}

function rememberHeight(key: string, height: number) {
	heightCache.delete(key);
	heightCache.set(key, height);
	evictOldest(heightCache, HEIGHT_CACHE_MAX);
}

const cssTransformCache = new Map<string, string>();
const CSS_CACHE_MAX = 256;

function transformSheet(sheet: string): string {
	const hit = cssTransformCache.get(sheet);
	if (hit !== undefined) {
		cssTransformCache.delete(sheet);
		cssTransformCache.set(sheet, hit);
		return hit;
	}
	const out = stripUnsupportedCss(sheet);
	cssTransformCache.set(sheet, out);
	evictOldest(cssTransformCache, CSS_CACHE_MAX);
	return out;
}

function fmtMs(ms: number) {
	if (ms < 1000) return `${Math.round(ms)}ms`;
	return `${(ms / 1000).toFixed(2)}s`;
}

function withHtmlMs(img: RenderedImage, htmlMs: number): RenderedImage {
	return { ...img, timings: { ...img.timings, htmlMs } };
}

function collectCssImages(
	css: string,
	missing: Set<string>,
	baseDir?: string,
): ImageAsset[] {
	const out: ImageAsset[] = [];
	const re = /url\("?(file:[^")]+|phi-css:[^")]+)"?\)/gi;
	const seen = new Set<string>();
	let m = re.exec(css);
	while (m) {
		const src = m[1];
		if (!src || seen.has(src)) {
			m = re.exec(css);
			continue;
		}
		seen.add(src);
		const file = src.startsWith("file:") ? safeDecodeFileUrl(src) : src;
		if (!file) {
			m = re.exec(css);
			continue;
		}
		const data = readLocalImage(file, missing, baseDir);
		if (data) out.push({ src, data });
		m = re.exec(css);
	}
	return out;
}

function contentExtent(n: {
	height: number;
	transform?: number[];
	children?: unknown[];
}): number {
	const ty = n.transform?.[5] ?? 0;
	let max = ty + (n.height || 0);
	for (const c of (n.children || []) as (typeof n)[])
		max = Math.max(max, contentExtent(c));
	return max;
}

export type RenderHtmlOptions = {
	width?: number;
	height?: number;
	format?: RenderFormat;
	quality?: number;
	effort?: number;
	alternates?: RenderEncoding[];
	baseDir?: string;
	id?: string;
	heightKey?: string;
	paintQuality?: PaintQuality;
	maxRatio?: number;
	signal?: AbortSignal;
	badge?: BadgeSide;
};

export class RenderEngine {
	private renderer: Renderer | undefined;
	private initPromise: Promise<Renderer> | undefined;
	private fonts: FontEntry[] = [];
	private fontQueue: FontEntry[] = [];
	private fontsReady: Promise<Renderer> | undefined;

	async init() {
		await this.getRenderer();
	}

	registerFont(entry: FontEntry) {
		this.fonts.push(entry);
		this.fontQueue.push(entry);
	}

	private getRenderer(): Promise<Renderer> {
		if (this.renderer) return Promise.resolve(this.renderer);
		if (!this.initPromise) {
			const job = Promise.resolve().then(() => {
				const renderer = new Renderer({
					cacheMaxBytes: RENDERER_CACHE_BYTES,
				});
				this.renderer = renderer;
				logger.ok("takumi renderer");
				return renderer;
			});
			this.initPromise = job;
			job.catch(() => {
				if (this.initPromise === job) this.initPromise = undefined;
			});
		}
		return this.initPromise;
	}

	/** Registers queued fonts once per process; started at boot to overlap data loading */
	warmFonts(): Promise<Renderer> {
		if (this.fontsReady && !this.fontQueue.length) return this.fontsReady;
		const batch = this.fontQueue.splice(0);
		const before = this.fontsReady ?? this.getRenderer();
		const ready = before.then(async (renderer) => {
			const started = performance.now();
			const results = await Promise.allSettled(
				batch.map((f) =>
					renderer.registerFont({
						name: f.name,
						data: f.data,
						weight: f.weight ?? 400,
						style: f.style ?? "normal",
						generic: f.generic,
					}),
				),
			);
			results.forEach((r, i) => {
				if (r.status === "rejected") {
					logger.error(
						`font ${batch[i]?.name} not registered: ${r.reason instanceof Error ? r.reason.message : r.reason}`,
					);
				}
			});
			if (batch.length) {
				logger.ok(
					`fonts registered (${batch.length}) in ${fmtMs(performance.now() - started)}`,
				);
			}
			return renderer;
		});
		this.fontsReady = ready;
		ready.catch(() => {
			this.fontQueue.unshift(...batch);
			if (this.fontsReady === ready) this.fontsReady = undefined;
		});
		return ready;
	}

	async renderHtml(
		rawHtml: string,
		opts: RenderHtmlOptions = {},
	): Promise<RenderedImage> {
		const started = performance.now();
		const signal = opts.signal;
		signal?.throwIfAborted();
		const fontsReady = this.warmFonts();
		const width = opts.width ?? 1200;
		const format = opts.format ?? "png";
		const quality = opts.quality ?? 90;
		const maxRatio = opts.maxRatio ?? PIXEL_RATIO;
		const baseDir = opts.baseDir ?? process.cwd();
		const id = opts.id || "html";

		// Jackets were already hydrated by the template's html() step
		let html = stripScripts(rawHtml);
		const sheets = collectStylesheets(html, baseDir);
		html = sheets.html;
		const rewritten = rewriteLocalUrls(html, baseDir);
		html = rewritten.html;
		const inline: string[] = [];
		html = html.replace(
			/<style\b[^>]*>([\s\S]*?)<\/style>/gi,
			(_m, css: string) => {
				inline.push(css);
				return "";
			},
		);

		const ja = isJapaneseDocument(rawHtml);
		const prepared = ja ? preferJapaneseFonts(html) : html;
		const sharedSheets = [
			...sheets.sheets,
			`.help_box, .line { overflow: visible !important; max-height: none !important; }`,
			...inline,
			...(opts.badge ? [SOURCE_BADGE_CSS] : []),
		].map((sheet) => transformSheet(ja ? preferJapaneseFonts(sheet) : sheet));
		const tAssets = performance.now();
		const missing = new Set(rewritten.missingImages);
		const cssImages = sharedSheets.flatMap((s) =>
			collectCssImages(s, missing, baseDir),
		);
		const missingImages = [...missing];
		if (missingImages.length) {
			const names = missingImages.slice(0, 5).map((f) => basename(f));
			logger.warn(
				`card ${id}: ${missingImages.length} image(s) missing: ${names.join(", ")}`,
			);
		}
		const wrappedHtml = wrapPixelRoot(prepared, opts.badge);
		const hasEmoji = mayHaveEmoji(prepared);
		const [local, remote] = await Promise.all([
			fitPaintImages(
				[...rewritten.images, ...cssImages].map((i) => ({
					src: i.src,
					data: i.data,
					cache: "auto" as const,
				})),
			),
			// Skip JS HTML parsing + tree building when there are no emoji; Takumi parses HTML natively in Rust
			hasEmoji
				? withRemoteImages(fromHtml(wrappedHtml).node, { emoji: true })
				: Promise.resolve<{ source: string | Node; images: ImageSource[] }>({
						source: wrappedHtml,
						images: [],
					}),
		]);
		const renderSource: Node | string =
			"node" in remote ? remote.node : remote.source;
		const assetsMs = performance.now() - tAssets;

		const paintQuality = opts.paintQuality ?? "fast";
		let height = opts.height;
		const heightKey = opts.heightKey
			? `${opts.heightKey}|w${width}`
			: undefined;
		let heightCached: "hit" | "miss" | undefined;
		if (height && height > 64 && heightKey) {
			heightCached = "hit";
			rememberHeight(heightKey, height);
			logger.info(`height cache hit ${heightKey} → ${height}`);
		} else if (!height && heightKey) {
			const cached = heightCache.get(heightKey);
			if (cached && cached > 64) {
				height = cached;
				heightCached = "hit";
				logger.info(`height cache hit ${heightKey} → ${cached}`);
			}
		}

		const renderer = await fontsReady;
		const fontFamilies = ja
			? ["NotoSansJP", ...PHI_FONT_FAMILIES.filter((f) => f !== "NotoSansJP")]
			: [...PHI_FONT_FAMILIES];
		const lang = ja ? "ja" : "zh-CN";
		const useNative =
			!opts.alternates?.length && (format === "webp" || format === "png");
		const paintLocked = (source: Node | string, images: ImageSource[]) =>
			renderLock.run(async () => {
				const measureHeight = async (ratio: number) => {
					signal?.throwIfAborted();
					const measured = await renderer.measure(source, {
						width: Math.round(width * ratio),
						height: Math.round(MEASURE_VIEWPORT_H * ratio),
						devicePixelRatio: ratio,
						css: [...sharedSheets, rootBoxCss(width), measureRootCss(width)],
						images,
						fontFamilies,
						lang,
						signal,
					});
					const boxW = (measured.width || 0) / ratio;
					const boxH = (measured.height || 0) / ratio;
					const extent = Math.max(
						1,
						Math.ceil(contentExtent(measured) / ratio),
					);
					let raw = Math.max(boxH, extent);
					if (
						extent >= MEASURE_VIEWPORT_H - 1 &&
						boxH > 64 &&
						boxH + MEASURE_SLACK_PX < extent
					) {
						raw = boxH;
					}
					const using = Math.min(
						MEASURE_VIEWPORT_H,
						Math.max(1, Math.ceil(raw) + MEASURE_SLACK_PX),
					);
					logger.info(
						`measured @${ratio}x box ${boxW}x${boxH} content ${extent} using ${using}`,
					);
					return using;
				};
				let measureMs: number | undefined;
				if (!height) {
					const tMeasure = performance.now();
					height = await measureHeight(PIXEL_RATIO);
					const { ratio } = fitPaint(
						width,
						height,
						PIXEL_RATIO,
						paintQuality,
						maxRatio,
					);
					if (ratio !== PIXEL_RATIO) height = await measureHeight(ratio);
					measureMs = performance.now() - tMeasure;
					if (heightKey) heightCached = "miss";
					if (heightKey && height > 64 && !missingImages.length)
						rememberHeight(heightKey, height);
				}

				const paint = fitPaint(
					width,
					height,
					PIXEL_RATIO,
					paintQuality,
					maxRatio,
				);
				if (paint.ratio < PIXEL_RATIO) {
					logger.warn(
						`paint ${id} ${width}x${height} ratio ${paint.ratio.toFixed(3)} (Takumi ${paint.width}x${paint.height})`,
					);
				}
				signal?.throwIfAborted();
				const t0 = performance.now();
				const buf = await renderer.render(source, {
					width: paint.width,
					height: paint.height,
					devicePixelRatio: paint.ratio,
					format: useNative ? format : "raw",
					...(useNative && format === "webp" ? { quality } : {}),
					css: [...sharedSheets, rootBoxCss(width), paintRootCss(width, paint)],
					images,
					fontFamilies,
					lang,
					signal,
				});
				const rasterMs = performance.now() - t0;
				return {
					buf,
					paint,
					height,
					ratio: paint.ratio,
					rasterMs,
					measureMs,
				};
			}, signal);

		let painted: Awaited<ReturnType<typeof paintLocked>>;
		try {
			painted = await paintLocked(renderSource, [...local, ...remote.images]);
		} catch (err) {
			if (signal?.aborted || !remote.images.length || !("node" in remote))
				throw err;
			const broken = await undecodableImages(renderer, remote.images);
			if (!broken.length) throw err;
			logger.warn(
				`card ${id}: dropped undecodable remote images ${broken.join(", ")}`,
			);
			markRemoteImagesFailed(broken);
			const gone = new Set(broken);
			painted = await paintLocked(dropRemoteImages(remote.node, gone), [
				...local,
				...remote.images.filter((i) => !gone.has(i.src)),
			]);
		}
		signal?.throwIfAborted();
		const { ratio, measureMs, rasterMs } = painted;
		height = painted.height;
		// Sharp encoding runs outside renderLock so the raster slot is free immediately
		const encoded = useNative
			? {
					main: {
						bytes: Buffer.from(painted.buf),
						mime: formatMime(format),
						ext: formatExt(format),
					},
					alternates: [] as EncodedImage[],
					encodeMs: 0,
				}
			: await encodeRaw(
					painted.buf,
					{ width: painted.paint.width, height: painted.paint.height },
					{ format, quality, effort: opts.effort },
					opts.alternates ?? [],
				);

		const ms = performance.now() - started;
		const ratioLabel = Number.isInteger(ratio)
			? String(ratio)
			: ratio.toFixed(3);
		const { main, alternates } = encoded;
		const sizes = [main, ...alternates]
			.map((img) => `${img.ext} ${img.bytes.length}B`)
			.join(" + ");
		const exts = [main, ...alternates].map((img) => img.ext).join("+");
		logger.ok(
			`card ${id} ${width}x${height} @${ratioLabel}x ${paintQuality} ${sizes} in ${Math.round(ms)}ms (raster ${fmtMs(rasterMs)} ${exts} ${fmtMs(encoded.encodeMs)})`,
		);
		return {
			bytes: main.bytes,
			mime: main.mime,
			ext: main.ext,
			...(alternates.length ? { alternates } : {}),
			width,
			height,
			timings: {
				assetsMs,
				measureMs,
				rasterMs,
				encodeMs: encoded.encodeMs,
				paintMs: ms,
				heightCache: heightCached,
			},
			...(missingImages.length ? { missingImages } : {}),
		};
	}

	async renderTemplate(
		def: TemplateDefinition,
		data: Record<string, unknown>,
		helpers: {
			compileArt: (page: string, data: Record<string, unknown>) => string;
			resources: string;
		},
		opts: {
			heightKey?: string;
			height?: number;
			paintQuality?: PaintQuality;
			encoding?: RenderEncoding;
			alternates?: RenderEncoding[];
			signal?: AbortSignal;
			badge?: boolean;
		} = {},
	): Promise<RenderedImage> {
		const started = performance.now();
		opts.signal?.throwIfAborted();
		const tHtml = performance.now();
		const html = await def.html(data, helpers);
		const htmlMs = performance.now() - tHtml;
		const img = await this.renderHtml(html, {
			width: def.width,
			height: opts.height ?? def.height,
			format: opts.encoding?.format ?? def.format,
			quality: opts.encoding ? opts.encoding.quality : def.quality,
			effort: opts.encoding?.effort,
			alternates: opts.alternates,
			baseDir: helpers.resources,
			id: def.id,
			heightKey: opts.heightKey,
			paintQuality: opts.paintQuality,
			maxRatio: def.maxRatio,
			signal: opts.signal,
			badge: opts.badge ? (def.badgeSide ?? "right") : undefined,
		});
		logger.info(
			`renderTemplate ${def.id} total ${fmtMs(performance.now() - started)}`,
		);
		return withHtmlMs(img, htmlMs);
	}

	async close() {
		this.renderer = undefined;
		this.initPromise = undefined;
		this.fontsReady = undefined;
		this.fontQueue = [...this.fonts];
	}
}

async function undecodableImages(
	renderer: Renderer,
	images: ImageSource[],
): Promise<string[]> {
	const out: string[] = [];
	for (const image of images) {
		try {
			await renderer.render(
				{ type: "image", src: image.src, width: 1, height: 1 },
				{
					width: 1,
					height: 1,
					format: "raw",
					images: [{ ...image, cache: "none" }],
				},
			);
		} catch {
			out.push(image.src);
		}
	}
	return out;
}

type PixmapSize = { width: number; height: number };

/** The pixmap is passed as-is (no copy) */
async function encodeRaw(
	raw: Buffer,
	size: PixmapSize,
	main: RenderEncoding,
	alternates: RenderEncoding[],
): Promise<{
	main: EncodedImage;
	alternates: EncodedImage[];
	encodeMs: number;
}> {
	const expected = size.width * size.height * 4;
	if (raw.byteLength !== expected) {
		throw new Error(
			`raw pixmap ${raw.byteLength}B != ${size.width}x${size.height}x4 (${expected}B)`,
		);
	}
	const t1 = performance.now();
	const [first, rest] = await Promise.all([
		encodeOne(raw, size, main),
		Promise.all(alternates.map((e) => encodeOne(raw, size, e))),
	]);
	return {
		main: first,
		alternates: rest,
		encodeMs: performance.now() - t1,
	};
}

async function encodeOne(
	raw: Buffer,
	size: PixmapSize,
	encoding: RenderEncoding,
): Promise<EncodedImage> {
	const pipeline = sharp(raw, {
		raw: { width: size.width, height: size.height, channels: 4 },
	});
	const quality = encoding.quality ?? 90;
	const bytes =
		encoding.format === "jpeg"
			? await pipeline.jpeg({ quality }).toBuffer()
			: encoding.format === "webp"
				? await pipeline.webp({ quality, effort: encoding.effort }).toBuffer()
				: await pipeline.png({ compressionLevel: 1 }).toBuffer();
	return {
		bytes,
		mime: formatMime(encoding.format),
		ext: formatExt(encoding.format),
	};
}
