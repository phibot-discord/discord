import { defineCommand } from "../../../../src/sdk/index.ts";
import { sendCard } from "../../lib/send-card.ts";
import { isBanned } from "../../lib/util.ts";

export default defineCommand({
	description: "B30 card counting only charts at or above this ACC",
	options: [
		{
			name: "acc",
			description: "Minimum ACC 0-100",
			type: "number",
			required: true,
		},
	],
	async execute(ctx, options) {
		if (await isBanned(ctx, "b19")) return;
		const acc = Number(options.acc);
		if (!Number.isFinite(acc) || acc < 0 || acc > 100) {
			await ctx.reply({ content: "acc must be 0-100.", ephemeral: true });
			return;
		}
		await sendCard(ctx, "b30", { accMin: acc, filename: "lmtacc" });
	},
});
