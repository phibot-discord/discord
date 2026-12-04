export function evictOldest<K>(map: Map<K, unknown>, max: number) {
	while (map.size > max) {
		const oldest = map.keys().next().value;
		if (oldest === undefined) break;
		map.delete(oldest);
	}
}

export function evictToBudget<K, V>(
	map: Map<K, V>,
	bytes: number,
	max: number,
	sizeOf: (value: V) => number,
): number {
	let total = bytes;
	while (total > max && map.size > 1) {
		const oldest = map.keys().next().value;
		if (oldest === undefined) break;
		const evicted = map.get(oldest);
		map.delete(oldest);
		if (evicted !== undefined) total -= sizeOf(evicted);
	}
	return total;
}

export class TtlLru<V> {
	private map = new Map<string, { until: number; value: V }>();
	constructor(private max: number) {}

	has(key: string) {
		const hit = this.map.get(key);
		if (!hit) return false;
		if (Date.now() < hit.until) return true;
		this.map.delete(key);
		return false;
	}

	get(key: string): V | undefined {
		const hit = this.map.get(key);
		if (!hit) return undefined;
		if (Date.now() >= hit.until) {
			this.map.delete(key);
			return undefined;
		}
		// Refresh LRU recency in one delete+set
		this.map.delete(key);
		this.map.set(key, hit);
		return hit.value;
	}

	/** The stored value even when expired; never deletes */
	peek(key: string): V | undefined {
		return this.map.get(key)?.value;
	}

	set(key: string, value: V, ttlMs: number) {
		const now = Date.now();
		this.map.delete(key);
		this.map.set(key, { until: now + ttlMs, value });
		if (this.map.size > this.max) {
			// Sweep expired entries before evicting live LRU keys
			for (const [k, entry] of this.map) {
				if (now >= entry.until) this.map.delete(k);
			}
			evictOldest(this.map, this.max);
		}
	}

	delete(key: string) {
		this.map.delete(key);
	}

	clear() {
		this.map.clear();
	}
}
