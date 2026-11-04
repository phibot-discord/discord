import {
	mkdirSync,
	readdirSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { poolAll } from "./pool.ts";
import type { R2Listed } from "./r2.ts";

export type MirrorResult = {
	listed: number;
	downloaded: number;
	kept: number;
	removed: number;
	failed: string[];
	bytes: number;
};

export type MirrorDeps = {
	list: (prefix: string) => Promise<R2Listed[]>;
	download: (item: R2Listed) => Promise<Buffer | undefined>;
	concurrency?: number;
	minFiles?: number;
	onProgress?: (done: number, total: number) => void;
};

function sizeOf(file: string): number | undefined {
	try {
		const st = statSync(file);
		return st.isFile() ? st.size : undefined;
	} catch {
		return undefined;
	}
}

function walk(dir: string, out: string[] = []): string[] {
	let names: string[];
	try {
		names = readdirSync(dir);
	} catch {
		return out;
	}
	for (const name of names) {
		const path = join(dir, name);
		let st: ReturnType<typeof statSync>;
		try {
			st = statSync(path);
		} catch {
			continue;
		}
		if (st.isDirectory()) walk(path, out);
		else out.push(path);
	}
	return out;
}

function pruneEmptyDirs(dir: string, root: string) {
	let names: string[];
	try {
		names = readdirSync(dir);
	} catch {
		return;
	}
	for (const name of names) {
		const path = join(dir, name);
		try {
			if (statSync(path).isDirectory()) pruneEmptyDirs(path, root);
		} catch {}
	}
	if (dir !== root && readdirSync(dir).length === 0)
		rmSync(dir, { recursive: true, force: true });
}

export async function mirrorJackets(
	dest: string,
	prefix: string,
	deps: MirrorDeps,
): Promise<MirrorResult> {
	const base = prefix.replace(/\/+$/, "");
	const listed = (await deps.list(`${base}/`)).filter(
		(o) => o.key.startsWith(`${base}/`) && !o.key.endsWith("/"),
	);
	if (listed.length < (deps.minFiles ?? 100))
		throw new Error(
			`R2 lists only ${listed.length} files under ${base}/, refusing to mirror`,
		);
	const wanted = new Map(
		listed.map(
			(o) =>
				[join(dest, ...o.key.slice(base.length + 1).split("/")), o] as const,
		),
	);
	const result: MirrorResult = {
		listed: listed.length,
		downloaded: 0,
		kept: 0,
		removed: 0,
		failed: [],
		bytes: 0,
	};
	rmSync(join(dest, ".git"), { recursive: true, force: true });
	for (const file of walk(dest)) {
		if (!wanted.has(file)) {
			rmSync(file, { force: true });
			result.removed += 1;
		}
	}
	const todo = [...wanted].filter(([file, o]) => {
		if (sizeOf(file) === o.size) {
			result.kept += 1;
			return false;
		}
		return true;
	});
	let done = 0;
	await poolAll(todo, deps.concurrency ?? 8, async ([file, o]) => {
		const body = await deps.download(o).catch(() => undefined);
		if (!body || (o.size && body.byteLength !== o.size)) {
			result.failed.push(o.key);
		} else {
			mkdirSync(dirname(file), { recursive: true });
			const part = `${file}.part`;
			writeFileSync(part, body);
			renameSync(part, file);
			result.downloaded += 1;
			result.bytes += body.byteLength;
		}
		done += 1;
		deps.onProgress?.(done, todo.length);
	});
	pruneEmptyDirs(dest, dest);
	return result;
}
