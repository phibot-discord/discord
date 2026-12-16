import { infoView } from "./info-common.ts";
import type { CardVariant } from "./types.ts";

export const variant: CardVariant = {
	tpl: "info-portrait",
	width: 720,
	prepare: (data, ctx) => ({
		...data,
		iv: infoView(data, ctx.locale, {
			nameW: 588,
			nameMax: 34,
			nameMin: 22,
			introW: 646,
			introMaxLines: 7,
			introMax: 24,
			introMin: 22,
			rks: { w: 672, h: 200 },
			data: { w: 672, h: 200 },
			acc: { w: 672, h: 200 },
		}),
	}),
};
