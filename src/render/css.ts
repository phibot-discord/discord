import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { evictOldest } from "../../plugins/phi/lib/lru.ts";
import { exists, readFile, stat } from "../vfs.ts";
import { isAllowedLocalAssetPath, safeDecodeFileUrl } from "./html.ts";

const flattenCache = new Map<string, { stamp: string; css: string }>();
const FLATTEN_CACHE_MAX = 64;

const IMPORT_RE = /@import\s+(?:url\()?['"]?([^'")]+)['"]?\)?\s*;/gi;
const URL_RE = /url\((['"]?)([^'")]+)\1\)/gi;

function flattenCss(
	source: string,
	fromFile: string,
	baseDir?: string,
	seen = new Set<string>(),
): string {
	const abs = fromFile.startsWith("phi-css://") ? fromFile : resolve(fromFile);
	if (seen.has(abs)) return "";
	seen.add(abs);
	let css = source;
	css = css.replace(IMPORT_RE, (_m, spec: string) => {
		const target = resolveCssPath(abs, spec.trim());
		if (!isAllowedLocalAssetPath(target, baseDir) || !exists(target))
			return `/* missing import ${spec} */`;
		return flattenCss(readFile(target, "utf8"), target, baseDir, seen);
	});
	css = css.replace(URL_RE, (m, _q: string, url: string) => {
		if (/^(data:|https?:|file:|phi-css:)/i.test(url)) return m;
		const file = resolveCssPath(abs, url);
		if (!isAllowedLocalAssetPath(file, baseDir) || !exists(file)) return m;
		if (file.startsWith("phi-css://")) return `url("${file}")`;
		return `url("${pathToFileURL(file).href}")`;
	});
	css = css.replace(/@font-face\s*\{[^}]*\}/gi, "");
	return css;
}

function resolveCssPath(fromFile: string, spec: string): string {
	if (spec.startsWith("phi-css://") || fromFile.startsWith("phi-css://")) {
		if (spec.startsWith("phi-css://")) return spec;
		return `phi-css://${spec.replace(/^\.\//, "")}`;
	}
	return resolve(dirname(fromFile), spec);
}

const UNSUPPORTED_CSS_HINT =
	/backdrop-filter|filter\s*:|writing-mode|perspective|rotate[3YXZ]|rotate3d|scaleY/i;

export function stripUnsupportedCss(css: string) {
	if (!UNSUPPORTED_CSS_HINT.test(css)) return css;
	return css
		.replace(/backdrop-filter\s*:[^;{}]+;?/gi, "")
		.replace(/(?<![-a-z])filter\s*:\s*(?!drop-shadow\b)[^;{}]+;?/gi, "")
		.replace(/writing-mode\s*:[^;{}]+;?/gi, "")
		.replace(/transform\s*:[^;{}]*perspective[^;{}]*;?/gi, "transform: none;")
		.replace(/transform\s*:[^;{}]*rotate[3YXZ][^;{}]*;?/gi, "transform: none;")
		.replace(/transform\s*:[^;{}]*rotate3d[^;{}]*;?/gi, "transform: none;")
		.replace(/transform\s*:[^;{}]*scaleY[^;{}]*;?/gi, "transform: none;");
}

export function collectRootVars(
	css: string,
	into = new Map<string, string>(),
): Map<string, string> {
	const blocks = css.matchAll(/(?::root|html)\s*\{([^{}]*)\}/gi);
	for (const block of blocks) {
		const body = block[1];
		if (!body) continue;
		for (const m of body.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
			const name = m[1];
			const value = m[2];
			if (!name || !value) continue;
			into.set(`--${name}`, value.trim());
		}
	}
	return into;
}

function hrefToPath(href: string, htmlDir: string): string | undefined {
	if (href.startsWith("phi-css://")) return href;
	if (href.startsWith("file:")) {
		try {
			return fileURLToPath(href);
		} catch {
			return safeDecodeFileUrl(href);
		}
	}
	if (isAbsolute(href)) return href;
	return resolve(htmlDir, href);
}

export function collectStylesheets(
	html: string,
	htmlDir: string,
): { html: string; sheets: string[] } {
	const sheets: string[] = [];
	const stripped = html.replace(
		/<link[^>]+rel=["']stylesheet["'][^>]*>/gi,
		(tag) => {
			const href = /href=["']([^"']+)["']/i.exec(tag)?.[1];
			if (!href) return "";
			const path = hrefToPath(href, htmlDir);
			if (path && isAllowedLocalAssetPath(path, htmlDir) && exists(path)) {
				sheets.push(flattenCssCached(path, htmlDir));
			}
			return "";
		},
	);
	return { html: stripped, sheets };
}

function flattenCssCached(path: string, baseDir?: string): string {
	let stamp = "phi-css";
	try {
		const s = stat(path);
		stamp = `${s.mtimeMs}|${s.size}`;
	} catch {}
	const hit = flattenCache.get(path);
	if (hit && hit.stamp === stamp) return hit.css;
	const css = flattenCss(readFile(path, "utf8"), path, baseDir);
	flattenCache.delete(path);
	flattenCache.set(path, { stamp, css });
	evictOldest(flattenCache, FLATTEN_CACHE_MAX);
	return css;
}

export function stripScripts(html: string): string {
	return html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
}

const FONT_LIST = /(font-family\s*:\s*)([^;{}"]*(?:"[^"]*"[^;{}"]*)*)/gi;
const JP = /\s*,?\s*["']?NotoSansJP["']?\s*(?=,|$)/g;
const SC = /(["']?)NotoSansSC\1/;

export function preferJapaneseFonts(css: string): string {
	return css.replace(FONT_LIST, (m, head: string, list: string) => {
		if (!SC.test(list)) return m;
		const rest = list.replace(JP, "").replace(/^\s*,\s*/, "");
		return `${head}${rest.replace(SC, (sc) => `NotoSansJP, ${sc}`)}`;
	});
}

export function isJapaneseDocument(html: string): boolean {
	return /<html\b[^>]*\blang=["']?ja\b/i.test(html);
}
