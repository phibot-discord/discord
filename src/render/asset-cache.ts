import { evictToBudget } from "../../plugins/phi/lib/lru.ts";
import { readFile, stat } from "../vfs.ts";

const MAX_BYTES = 64 * 1024 * 1024;
const MAX_SINGLE_FILE_BYTES = 16 * 1024 * 1024;

const cache = new Map<string, { stamp: string; data: Buffer }>();
let totalBytes = 0;

export function readAssetCached(path: string): Buffer {
	const s = stat(path);
	if (!s.isFile()) throw new Error(`not a file: ${path}`);
	if (s.size > MAX_SINGLE_FILE_BYTES) {
		throw new Error(`asset too large: ${path} (${s.size}B)`);
	}
	const stamp = `${s.mtimeMs}|${s.size}`;
	const hit = cache.get(path);
	if (hit && hit.stamp === stamp) {
		cache.delete(path);
		cache.set(path, hit);
		return hit.data;
	}
	const data = readFile(path);
	if (hit) totalBytes -= hit.data.byteLength;
	cache.delete(path);
	cache.set(path, { stamp, data });
	totalBytes += data.byteLength;
	totalBytes = evictToBudget(
		cache,
		totalBytes,
		MAX_BYTES,
		(entry) => entry.data.byteLength,
	);
	return data;
}
