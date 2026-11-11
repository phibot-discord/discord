import { defineCommand } from "../../../../src/sdk/index.ts";
import { rangeFilter } from "../../lib/range-filter.ts";
import { sendSnapshot } from "../../lib/send-snapshot.ts";
import { isBanned, RANK_CHOICES } from "../../lib/util.ts";

export default defineCommand({
	description: "Progress for a constant range",
	options: [
		{
			name: "min",
			description: "Min constant",
			type: "number",
			required: true,
		},
		{
			name: "max",
			description: "Max constant (default = min)",
			type: "number",
		},
		{
			name: "rank",
			description: "Limit to one difficulty",
			type: "string",
			choices: RANK_CHOICES,
		},
	],
	async execute(ctx, options) {
		if (await isBanned(ctx, "b19")) return;
		const filter = rangeFilter(options);
		if (typeof filter === "string") {
			await ctx.reply({ content: filter, ephemeral: true });
			return;
		}
		await sendSnapshot(ctx, "progress", filter);
	},
});
