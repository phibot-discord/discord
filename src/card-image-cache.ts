import { kvKey } from "../plugins/phi/lib/const.ts";
import {
	b30AvgKindOf,
	rankBandShowOf,
	rankScopeOf,
	type UserNotes,
} from "../plugins/phi/lib/notes.ts";
import type { CardSlot } from "./cache.ts";
import type { PaintQuality } from "./render/paint-budget.ts";
import type { RenderEncoding } from "./sdk/index.ts";

export const RENDER_VERSION = "v59";

export const CARD_DISPLAY = {
	format: "webp",
	quality: 80,
	effort: 2,
} as const satisfies RenderEncoding;

const PAINT_QUALITY: PaintQuality = "fast";

export type CardImageCacheInput = {
	kind: string;
	userId: string;
	saveRevision: string;
	locale: string;
	epoch: string;
	count: string;
	theme: string;
	analysisFlag: string;
	tagFlag: string;
	statsFlag: string;
	sdFlag?: string;
	avgFlag: string;
	background: string;
	/** Layout style; "classic" adds no key part so classic etags stay stable */
	style: string;
	/** Kind-specific discriminator (e.g. the per-song card's chart, level and day) */
	extra?: string;
	levels?: string;
	source?: string;
	renderVersion: string;
};

export function cardCacheInput(args: {
	kind: string;
	userId: string;
	saveRevision: string;
	locale: string;
	epoch: string;
	count: number;
	notes: Pick<
		UserNotes,
		| "theme"
		| "showB30Analysis"
		| "allowApiUsage"
		| "b30AvgKind"
		| "b30AvgColor"
		| "rankScope"
		| "rankBandShow"
		| "cardBackground"
	>;
	tagOn: boolean;
	statsOn: boolean;
	sdExcludeP3?: boolean;
	style?: string;
	extra?: string;
	levels?: string;
	source?: string;
}): CardImageCacheInput {
	const { notes } = args;
	return {
		kind: args.kind,
		userId: args.userId,
		saveRevision: args.saveRevision,
		locale: `locale:${args.locale}`,
		epoch: args.epoch,
		count: String(args.count),
		theme: notes.theme,
		renderVersion: RENDER_VERSION,
		analysisFlag: notes.showB30Analysis === false ? "a0" : "a1",
		tagFlag: args.tagOn ? "t1" : "t0",
		statsFlag: args.statsOn ? "s1" : "s0",
		sdFlag: args.sdExcludeP3 ? "sd:xp3:2" : undefined,
		avgFlag: avgFlag(notes),
		background: notes.cardBackground?.trim() || "random",
		style: args.style || "classic",
		extra: args.extra,
		levels: args.levels,
		source: args.source,
	};
}

/**
 * Badge mode as drawn: bot-only modes share "all"; API off keeps its own key; rank's
 * scope only when not "all", and what its ±0.05 badge shows only when not the place
 */
function avgFlag(
	notes: Pick<
		UserNotes,
		| "allowApiUsage"
		| "b30AvgKind"
		| "b30AvgColor"
		| "rankScope"
		| "rankBandShow"
	>,
): string {
	if (notes.allowApiUsage === false) return "avg:none";
	const kind = b30AvgKindOf(notes);
	const scope = rankScopeOf(notes);
	const band = rankBandShowOf(notes) === "percent" ? "-pct" : "";
	const mode =
		kind === "rank" && scope !== "all" ? `rank-${scope}${band}` : kind;
	return `avg:${mode}:${notes.b30AvgColor || "blue"}`;
}

export function cardEncodingPart(encoding: RenderEncoding): string {
	return `${encoding.format}${encoding.quality ?? ""}`;
}

export function cardCacheParts(
	input: CardImageCacheInput,
	suffix: string,
): string[] {
	return [
		input.kind,
		input.userId,
		input.saveRevision,
		input.locale,
		PAINT_QUALITY,
		...(suffix === "height" ? [] : [input.epoch || "0"]),
		input.count,
		input.theme || "default",
		input.analysisFlag,
		input.tagFlag,
		input.statsFlag,
		...(input.sdFlag ? [input.sdFlag] : []),
		input.avgFlag,
		input.background || "random",
		...(input.style && input.style !== "classic"
			? [`style:${input.style}`]
			: []),
		...(input.extra ? [input.extra] : []),
		...(input.levels ? [`lv:${input.levels.slice(0, 12)}`] : []),
		...(input.source ? [`src:${input.source}`] : []),
		input.renderVersion,
		suffix,
	];
}

/** Where R2 files the card: what makes it stale (save, epoch, renderer) apart from what a user picks */
export function cardSlot(
	input: CardImageCacheInput,
	encoding: RenderEncoding,
): CardSlot {
	return {
		userId: input.userId,
		kind: input.kind,
		version: [input.saveRevision, input.epoch || "0", input.renderVersion].join(
			"|",
		),
		variant: cardCacheParts(input, cardEncodingPart(encoding)).join("|"),
		format: encoding.format,
	};
}

export function parseCachedHeight(raw: unknown): number | undefined {
	const n = typeof raw === "number" ? raw : Number(raw);
	if (!Number.isFinite(n) || n <= 64) return;
	return Math.round(n);
}

export function cardEpochKey(userId: string): string {
	return kvKey("webCardEpoch", userId);
}

export async function getCardEpoch(
	store: { get: (key: string) => Promise<unknown> },
	userId: string,
): Promise<string> {
	const raw = await store.get(cardEpochKey(userId));
	return raw == null ? "" : String(raw);
}
