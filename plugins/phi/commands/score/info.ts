import { defineCommand } from "../../../../src/sdk/index.ts";
import {
	STYLE_OPTION_DESC,
	sendCard,
	styleChoices,
} from "../../lib/send-card.ts";
import { isBanned } from "../../lib/util.ts";

export default defineCommand({
	description: "Player stats card",
	options: [
		{
			name: "style",
			description: STYLE_OPTION_DESC,
			type: "string",
			choices: styleChoices("info"),
		},
	],
	async execute(ctx, options) {
		if (await isBanned(ctx, "b19")) return;
		await sendCard(ctx, "info", {
			style: options.style ? String(options.style) : undefined,
		});
	},
});
