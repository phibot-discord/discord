import type { LevelKind } from "./const.ts";
import type { ProgressFilter } from "./snapshot.ts";

const LEVELS = new Set(["EZ", "HD", "IN", "AT"]);

export function rangeFilter(raw: {
	min?: unknown;
	max?: unknown;
	rank?: unknown;
}): ProgressFilter | string {
	const min = raw.min == null ? undefined : Number(raw.min);
	const max = raw.max == null ? min : Number(raw.max);
	if (
		(min != null && !Number.isFinite(min)) ||
		(max != null && !Number.isFinite(max))
	)
		return "min and max must be numbers.";
	const lo = min != null && max != null ? Math.min(min, max) : min;
	const hi = min != null && max != null ? Math.max(min, max) : max;
	const rank = raw.rank ? String(raw.rank).toUpperCase() : undefined;
	if (rank && !LEVELS.has(rank)) return "rank must be EZ, HD, IN or AT.";
	const parts = [
		rank,
		lo != null || hi != null
			? `${(lo ?? 0).toFixed(1)}–${(hi ?? 18).toFixed(1)}`
			: undefined,
	].filter(Boolean);
	return {
		...(lo != null ? { min: lo } : {}),
		...(hi != null ? { max: hi } : {}),
		...(rank ? { levels: [rank as LevelKind] } : {}),
		...(parts.length ? { label: parts.join(" ") } : {}),
	};
}
