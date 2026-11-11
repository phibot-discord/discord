import { defineCommand } from "../../../../src/sdk/index.ts";
import { sendSnapshot } from "../../lib/send-snapshot.ts";
import { isBanned } from "../../lib/util.ts";

export default defineCommand({
	description: "Progress for one level band (e.g. 14 covers 14.0–14.9)",
	options: [
		{
			name: "difficulty",
			description: "Integer difficulty (e.g. 14)",
			type: "number",
			required: true,
		},
	],
	async execute(ctx, options) {
		if (await isBanned(ctx, "b19")) return;
		const d = Math.floor(Number(options.difficulty));
		if (!Number.isFinite(d) || d < 1 || d > 18) {
			await ctx.reply({ content: "difficulty must be 1-18.", ephemeral: true });
			return;
		}
		await sendSnapshot(ctx, "progress", {
			min: d,
			max: d + 0.9,
			label: `Lv.${d}`,
		});
	},
});
