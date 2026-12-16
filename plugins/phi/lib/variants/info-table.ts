import { infoView } from "./info-common.ts";
import type { CardVariant } from "./types.ts";

export const variant: CardVariant = {
	tpl: "info-table",
	width: 1200,
	prepare: (data, ctx) => ({
		...data,
		iv: infoView(data, ctx.locale, {
			nameW: 1028,
			nameMax: 34,
			nameMin: 20,
			nameMeta: { clg: 234, dataPad: 114, dataPx: 22 },
			introW: 494,
			introMaxLines: 5,
			introMax: 22,
			introMin: 18,
			rks: { w: data.phira === true ? 524 : 330, h: 132 },
			data: { w: 330, h: 132 },
			acc: { w: data.phira === true ? 524 : 330, h: 132 },
		}),
	}),
};
