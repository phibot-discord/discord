import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import {
	basename,
	dirname,
	extname,
	isAbsolute,
	join,
	resolve,
	sep,
} from "node:path";
import { pathToFileURL } from "node:url";
import { artFactories } from "../../plugins/phi/art-compiled.ts";
import { assetsDir, illDir } from "../paths.ts";
import { exists } from "../vfs.ts";
import {
	type ArtFactory,
	type ArtRenderOptions,
	artImports,
	artKey,
	resolveArtPath,
} from "./art-runtime.ts";
import { readAssetCached } from "./asset-cache.ts";

const factories = artFactories as Record<string, ArtFactory>;

function renderOptions(filename: string): ArtRenderOptions {
	const options: ArtRenderOptions = {
		filename,
		resolveFilename: (src, opts) => resolveArtPath(src, opts.filename),
		include: (src, data, blocks, opts) => {
			const resolved = opts.resolveFilename(src, opts);
			const key = artKey(resolved);
			const factory = factories[key];
			if (!factory) throw new Error(`template not found: ${resolved}`);
			return factory(artImports, renderOptions(resolved))(
				data,
				blocks as object | undefined,
			);
		},
	};
	return options;
}

export function compileArt(
	file: string,
	data: Record<string, unknown>,
): string {
	const factory = factories[artKey(file)];
	if (!factory) throw new Error(`template not found: ${file}`);
	return factory(artImports, renderOptions(file))(data);
}

const SRC_RE = /\b(?:src|href)=["']([^"']+)["']/gi;

export type ImageAsset = { src: string; data: Buffer };

const FOLD_CASE = process.platform === "darwin" || process.platform === "win32";

function canonicalPath(p: string): string {
	let head = resolve(/*turbopackIgnore: true*/ p);
	const tail: string[] = [];
	for (;;) {
		try {
			const real = join(
				realpathSync.native(/*turbopackIgnore: true*/ head),
				...tail,
			);
			return FOLD_CASE ? real.toLowerCase() : real;
		} catch {
			const parent = dirname(head);
			if (parent === head) return FOLD_CASE ? head.toLowerCase() : head;
			tail.unshift(basename(head));
			head = parent;
		}
	}
}

function isUnderRoot(target: string, root: string): boolean {
	const base = canonicalPath(root);
	const prefix = base.endsWith(sep) ? base : `${base}${sep}`;
	return target === base || target.startsWith(prefix);
}

function isPhiTempSubdir(target: string): boolean {
	for (const tmp of [tmpdir(), "/tmp"]) {
		const base = canonicalPath(tmp);
		const prefix = base.endsWith(sep) ? base : `${base}${sep}`;
		if (!target.startsWith(prefix)) continue;
		const rest = target.slice(prefix.length);
		const first = rest.split(sep)[0] ?? "";
		if (first.startsWith("phi-")) return true;
	}
	return false;
}

export function isAllowedLocalAssetPath(
	file: string,
	baseDir?: string,
): boolean {
	if (!file || file.includes("\0")) return false;
	if (file.startsWith("phi-css://")) return true;
	const target = canonicalPath(file);
	if (isPhiTempSubdir(target)) return true;
	const roots = [
		assetsDir(),
		illDir(),
		process.env.PHI_ILL_CACHE?.trim() || "/tmp/phi-web-ill",
		process.env.PHI_INFO_CACHE?.trim() || "/tmp/phi-web-info",
		"/tmp/phi-web-ill-blur",
	];
	if (baseDir && baseDir !== process.cwd()) roots.push(baseDir);
	for (const root of roots) {
		if (isUnderRoot(target, root)) return true;
	}
	return false;
}

export function safeDecodeFileUrl(spec: string): string | undefined {
	try {
		return decodeURIComponent(spec.replace(/^file:\/\//i, ""));
	} catch {
		return undefined;
	}
}

function localFileFromSpec(spec: string, baseDir: string): string | undefined {
	if (/^(data:|https?:|cid:|#|phi-css:)/i.test(spec)) return undefined;
	let file = spec.startsWith("file://") ? safeDecodeFileUrl(spec) : spec;
	if (!file) return undefined;
	if (!isAbsolute(file) && !file.startsWith("phi-css://"))
		file = resolve(baseDir, file);
	if (!isAllowedLocalAssetPath(file, baseDir)) return undefined;
	return file;
}

export function collectLocalAssetPaths(
	html: string,
	baseDir: string,
): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	for (const m of html.matchAll(SRC_RE)) {
		const spec = m[1];
		if (!spec) continue;
		const file = localFileFromSpec(spec, baseDir);
		if (!file || seen.has(file)) continue;
		seen.add(file);
		out.push(file);
	}
	return out;
}

const ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	"#34": '"',
	"#38": "&",
	"#39": "'",
	"#60": "<",
	"#62": ">",
};

function imageFileFromSpec(spec: string, baseDir: string): string | undefined {
	const file = localFileFromSpec(spec, baseDir);
	if (!file || !spec.includes("&") || exists(file)) return file;
	const plain = localFileFromSpec(
		spec.replace(
			/&(amp|lt|gt|quot|#34|#38|#39|#60|#62);/g,
			(m, name: string) => ENTITIES[name] ?? m,
		),
		baseDir,
	);
	return plain && exists(plain) ? plain : file;
}

export function readLocalImage(
	file: string,
	missing: Set<string>,
	baseDir?: string,
): Buffer | undefined {
	if (!isAllowedLocalAssetPath(file, baseDir)) return undefined;
	try {
		if (exists(file)) return readAssetCached(file);
	} catch {}
	if (isImage(file)) missing.add(file);
	return undefined;
}

export function rewriteLocalUrls(
	html: string,
	baseDir: string,
): { html: string; images: ImageAsset[]; missingImages: string[] } {
	SRC_RE.lastIndex = 0;
	const images: ImageAsset[] = [];
	const missing = new Set<string>();
	const seen = new Set<string>();
	const html2 = html.replace(SRC_RE, (m, spec: string) => {
		if (/^data:image\/[a-z0-9.+-]+;base64,/i.test(spec)) {
			if (!seen.has(spec)) {
				seen.add(spec);
				images.push({
					src: spec,
					data: Buffer.from(spec.slice(spec.indexOf(",") + 1), "base64"),
				});
			}
			return m;
		}
		const file = imageFileFromSpec(spec, baseDir);
		if (!file) return m;
		const url = file.startsWith("phi-css://") ? file : pathToFileURL(file).href;
		if (!isImage(file)) return exists(file) ? m.replace(spec, url) : m;
		if (!seen.has(url)) {
			const data = readLocalImage(file, missing, baseDir);
			if (!data) return m;
			seen.add(url);
			images.push({ src: url, data });
		}
		return m.replace(spec, url);
	});
	return { html: html2, images, missingImages: [...missing] };
}

function isImage(file: string) {
	return [".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".bmp"].includes(
		extname(file).toLowerCase(),
	);
}
