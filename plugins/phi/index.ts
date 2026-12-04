import { existsSync } from "node:fs";
import { join } from "node:path";
import { type CardKind, isCardKind } from "../../src/card-kinds.ts";
import { applyIllPaths, hydrateIlls } from "../../src/ill.ts";
import { loadIllLevels } from "../../src/ill-levels.ts";
import { logger } from "../../src/logger.ts";
import { illDir, phiCssHref } from "../../src/paths.ts";
import { r2Ready } from "../../src/r2.ts";
import { PHI_FONT_FILES } from "../../src/render/fonts.ts";
import { collectLocalAssetPaths } from "../../src/render/html.ts";
import {
	type ProgressSnap,
	progressSnapHtml,
	SNAP_PROGRESS,
	SNAP_TARGETS,
	SNAP_W,
	type TargetsSnap,
	targetsSnapHtml,
} from "../../src/render/snapshot.ts";
import { type App, definePlugin, defineTemplate } from "../../src/sdk/index.ts";
import { ensureSongInfo, onCatalogReload } from "../../src/song-info.ts";
import { hydrateCss, readdir, stat } from "../../src/vfs.ts";
import { PHI_CSS } from "./css/bundle.ts";
import { blurCardBackgrounds, contrastOverBackground } from "./lib/blur.ts";
import { cardCopy, resolvePhiLocale } from "./lib/card-i18n.ts";
import { Catalog } from "./lib/catalog.ts";
import { classicPrepare, stripInlineFilters } from "./lib/classic.ts";
import { kvKey } from "./lib/const.ts";
import { bootPhiRuntime, type PhiRuntime } from "./lib/runtime.ts";
import { cardVariant } from "./lib/variants/index.ts";

function cssLink(file: string) {
	return `<link rel="stylesheet" href="${phiCssHref(file)}">`;
}

function artPages(htmlRoot: string): { app: string; tpl: string }[] {
	const out: { app: string; tpl: string }[] = [];
	let dirs: string[] = [];
	try {
		dirs = readdir(htmlRoot);
	} catch {
		return out;
	}
	for (const app of dirs) {
		const dir = join(htmlRoot, app);
		try {
			if (!stat(dir).isDirectory()) continue;
			for (const f of readdir(dir)) {
				if (f.endsWith(".art")) out.push({ app, tpl: f.slice(0, -4) });
			}
		} catch {
			/* skip */
		}
	}
	return out;
}

function pickTip(tips: string[]): string {
	const list = tips.map((t) => t.trim()).filter(Boolean);
	if (!list.length) return "";
	return list[Math.floor(Math.random() * list.length)]!;
}

/** CSS width per template; anything else uses the configured default (1200) */
const TEMPLATE_WIDTH: Record<string, number> = {
	update: 800,
};

const TEMPLATE_MAX_RATIO: Record<string, number> = {
	update: 3,
};

/**
 * Alternative card layouts (see lib/variants) are self-contained templates: they get
 * only variant-base.css plus their own <tpl>.css, none of the classic markup rewrites
 */
function polishVariantHtml(html: string, tpl: string) {
	let out = html.replace(/<title>[^<]*<\/title>/gi, "<title>phi</title>");
	out = out.replace(/<script\b[\s\S]*?<\/script>/gi, "");
	out = stripInlineFilters(out);
	const links = cssLink("variant-base.css") + cssLink(`${tpl}.css`);
	if (out.includes("</head>")) return out.replace("</head>", `${links}</head>`);
	return links + out;
}

function screenshotTheme(theme: unknown) {
	const t = String(theme || "default");
	if (t === "snow" || t === "topText" || t === "foolsDay") return "default";
	return t;
}

async function setupPhi(app: App) {
	const resources = app.config.paths.phiResources;
	const fontDir = join(resources, "html/common/font");
	hydrateCss(PHI_CSS);

	if (!existsSync(join(illDir(), "illLow")) && !r2Ready()) {
		logger.warn(
			"chart illustrations missing — run /admin phi downill (cards render without jackets until then)",
		);
	}
	// Run independent startup I/O in parallel (fonts, catalog, KV aliases, per-level jackets)
	const [, , extraNicks, initialLevels] = await Promise.all([
		app.fonts.fromDir(fontDir, PHI_FONT_FILES),
		ensureSongInfo(),
		app.db.get(kvKey("nicklist")).catch(() => undefined),
		loadIllLevels().catch(() => new Map<string, readonly string[]>()),
	]);
	const catalog = new Catalog(resources).load();
	onCatalogReload(() => catalog.load());
	if (extraNicks) {
		try {
			catalog.loadExtraNicks(
				JSON.parse(extraNicks) as Record<string, string[]>,
			);
		} catch {
			/* ignore */
		}
	}
	app.service("phi.catalog", catalog);
	app.service("phi.resources", resources);
	logger.ok(`phi catalog: ${catalog.size} songs`);
	let runtime: PhiRuntime | undefined;
	try {
		const rt = await bootPhiRuntime(app, { loadInfo: false });
		app.service("phi.runtime", rt);
		runtime = rt;
		rt.getInfo.setIllLevels(initialLevels);
		onCatalogReload(
			() =>
				void loadIllLevels()
					.then((map) => rt.getInfo.setIllLevels(map))
					.catch(() => undefined),
		);
	} catch (err) {
		logger.error(
			`phi runtime failed: ${err instanceof Error ? err.message : err}`,
		);
	}

	app.template(
		defineTemplate({
			id: SNAP_PROGRESS,
			width: SNAP_W,
			format: "png",
			html: (raw) => progressSnapHtml(raw as ProgressSnap),
		}),
	);
	app.template(
		defineTemplate({
			id: SNAP_TARGETS,
			width: SNAP_W,
			format: "png",
			html: (raw) => targetsSnapHtml(raw as TargetsSnap),
		}),
	);

	const scale = app.config.render.scale || 1;
	const pages = artPages(join(resources, "html"));
	const format = app.config.render.format;
	const quality = app.config.render.quality;
	const width = app.config.render.width;
	const res = resources.replace(/\\/g, "/");

	for (const { app: kind, tpl } of pages) {
		const id = `phi/${kind}/${tpl}`;
		const variant = cardVariant(tpl);
		app.template(
			defineTemplate({
				id,
				width:
					variant?.width ||
					TEMPLATE_WIDTH[tpl] ||
					TEMPLATE_WIDTH[kind] ||
					width,
				format: ["b19", "update", "userinfo", "song"].includes(kind)
					? "jpeg"
					: format,
				quality,
				maxRatio: variant
					? variant.maxRatio
					: (TEMPLATE_MAX_RATIO[tpl] ?? TEMPLATE_MAX_RATIO[kind]),
				badgeSide: kind === "song" ? "left" : undefined,
				html: async (raw, helpers) => {
					const d = raw as {
						theme?: unknown;
						tips?: unknown;
						locale?: unknown;
						hideRecordStats?: unknown;
						cardKind?: unknown;
					};
					const locale = resolvePhiLocale(d.locale);
					const t = cardCopy(locale);
					const tips = String(d.tips || pickTip(catalog.tips));
					const prepare = variant ? variant.prepare : classicPrepare(tpl);
					const data = prepare
						? await prepare(raw, {
								kind: (typeof d.cardKind === "string" && isCardKind(d.cardKind)
									? d.cardKind
									: kind === "update"
										? "hisb30"
										: "b30") as CardKind,
								locale,
								catalog,
								rt: runtime,
							})
						: raw;
					const compiled = helpers.compileArt(`${kind}/${tpl}`, {
						sys: { scale: `style="transform:scale(${scale})"` },
						Math,
						_imgPath: `${res}/html/otherimg/`,
						...data,
						locale,
						lang: locale === "zh" ? "zh-cn" : locale === "ja" ? "ja" : "en",
						t,
						tips,
						theme: screenshotTheme(d.theme),
					});
					let html = variant ? polishVariantHtml(compiled, tpl) : compiled;
					const map = await hydrateIlls(
						collectLocalAssetPaths(html, resources),
					);
					html = applyIllPaths(html, map);
					return contrastOverBackground(await blurCardBackgrounds(html));
				},
			}),
		);
	}
	logger.ok(`phi templates: ${pages.length} art pages (takumi)`);
}

export default definePlugin({
	name: "phi",
	description: "Phigros query plugin",
	setup: setupPhi,
});
