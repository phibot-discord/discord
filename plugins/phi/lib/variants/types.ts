import type { CardKind } from "../../../../src/card-kinds.ts";
import type { PhiLocale } from "../card-i18n.ts";
import type { Catalog } from "../catalog.ts";
import type { PhiRuntime } from "../runtime.ts";

export type CardData = Record<string, unknown>;

export type VariantContext = {
	kind: CardKind;
	locale: PhiLocale;
	catalog: Catalog;
	rt?: PhiRuntime;
};

export type CardVariant = {
	tpl: string;
	width: number;
	maxRatio?: number;
	prepare?: (
		data: CardData,
		ctx: VariantContext,
	) => CardData | Promise<CardData>;
};
