import type { GameKeyBlock, KeyType } from "./game-key.ts";

export const UNLOCKS_VERSION = 1;

export type UnlockCounts = [unlocked: number, read: number];

export type UnlockLists = {
	collection: Record<string, UnlockCounts>;
	avatar: string[];
	single: string[];
	illustration: string[];
};

export type UnlocksError = "missing" | "version" | "format";

export type SaveUnlocks =
	| { v: typeof UNLOCKS_VERSION; error: UnlocksError }
	| ({ v: typeof UNLOCKS_VERSION } & UnlockLists);

const ERRORS: readonly UnlocksError[] = ["missing", "version", "format"];

function flagOf(
	types: readonly KeyType[],
	flags: readonly number[],
	type: KeyType,
): number | undefined {
	const at = types.indexOf(type);
	return at < 0 ? undefined : (flags[at] ?? 0);
}

export function compactUnlocks(block: GameKeyBlock): SaveUnlocks {
	const collection = new Map<string, UnlockCounts>();
	const avatar = new Set<string>();
	const single = new Set<string>();
	const illustration = new Set<string>();
	for (const { name, types, flags } of block.entries) {
		const unlocked = flagOf(types, flags, "collection");
		if (unlocked !== undefined)
			collection.set(name, [unlocked, flagOf(types, flags, "read") ?? 0]);
		if (types.includes("avatar")) avatar.add(name);
		if (types.includes("single")) single.add(name.trim());
		if (types.includes("illustration")) illustration.add(name.trim());
	}
	return {
		v: UNLOCKS_VERSION,
		collection: Object.fromEntries(collection),
		avatar: [...avatar],
		single: [...single],
		illustration: [...illustration],
	};
}

function isCount(n: unknown): n is number {
	return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 255;
}

function countsOf(raw: unknown): Record<string, UnlockCounts> | undefined {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
	const out = new Map<string, UnlockCounts>();
	for (const [key, value] of Object.entries(raw)) {
		if (!Array.isArray(value) || value.length !== 2) return undefined;
		const [unlocked, read] = value;
		if (!isCount(unlocked) || !isCount(read)) return undefined;
		out.set(key, [unlocked, read]);
	}
	return Object.fromEntries(out);
}

function namesOf(raw: unknown): string[] | undefined {
	return Array.isArray(raw) && raw.every((s) => typeof s === "string")
		? raw
		: undefined;
}

export function parseUnlocks(raw: unknown): SaveUnlocks | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const o = raw as Record<string, unknown>;
	if (o.v !== UNLOCKS_VERSION) return undefined;
	if (o.error !== undefined) {
		const error = ERRORS.find((e) => e === o.error);
		return error ? { v: UNLOCKS_VERSION, error } : undefined;
	}
	const collection = countsOf(o.collection);
	const avatar = namesOf(o.avatar);
	const single = namesOf(o.single);
	const illustration = namesOf(o.illustration);
	if (!collection || !avatar || !single || !illustration) return undefined;
	return { v: UNLOCKS_VERSION, collection, avatar, single, illustration };
}
