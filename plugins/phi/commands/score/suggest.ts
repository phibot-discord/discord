import { defineCommand } from "../../../../src/sdk/index.ts";
import { sendSnapshot } from "../../lib/send-snapshot.ts";
import { isBanned } from "../../lib/util.ts";

export default defineCommand({
	description:
		"Next targets: the accuracy each chart needs for your next RKS step",
	async execute(ctx) {
		if (await isBanned(ctx, "b19")) return;
		await sendSnapshot(ctx, "targets");
	},
});
