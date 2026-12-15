import { infoView } from "./info-common.ts";
import type { CardVariant } from "./types.ts";

export const variant: CardVariant = {
	tpl: "info-portrait",
	width: 720,
	prepare: (data, ctx) => ({
		...data,
		iv: infoView(data, ctx.locale, {
			nameW: 552,
			nameMax: 34,
			nameMin: 22,
			introW: 614,
			introMaxLines: 7,
			introMax: 24,
			introMin: 22,
			rks: { w: 640, h: 200 },
			data: { w: 640, h: 200 },
			acc: { w: 640, h: 200 },
		}),
	}),
};
