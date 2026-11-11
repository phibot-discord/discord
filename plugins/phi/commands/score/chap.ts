import { defineCommand } from "../../../../src/sdk/index.ts";
import { sendSnapshot } from "../../lib/send-snapshot.ts";
import { isBanned, phiRt } from "../../lib/util.ts";

export default defineCommand({
	description: "Progress for one chapter",
	options: [
		{
			name: "chapter",
			description: "Chapter name or ALL / help",
			type: "string",
			required: true,
		},
	],
	async execute(ctx, options) {
		if (await isBanned(ctx, "b19")) return;
		const msg = String(options.chapter || "").trim();
		if (!msg || msg.toUpperCase() === "HELP") {
			await ctx.reply(
				"Use `/phi score chap chapter:ALL` or a chapter nick (e.g. 单曲精选集).",
			);
			return;
		}
		if (msg.toUpperCase() === "ALL") {
			await sendSnapshot(ctx, "progress");
			return;
		}
		const rt = phiRt(ctx);
		const chap = rt.getInfo.chapNick
			? (rt.fCompute.fuzzySearch?.(msg.toUpperCase(), rt.getInfo.chapNick)?.[0]
					?.value ?? msg)
			: msg;
		const ids = new Set(
			Object.values(rt.getInfo.ori_info)
				.filter((info) => info.chapter === chap)
				.map((info) => info.id),
		);
		if (!ids.size) {
			await ctx.reply({
				content: `No chapter matching \`${msg}\`.`,
				ephemeral: true,
			});
			return;
		}
		await sendSnapshot(ctx, "progress", { ids, label: chap });
	},
});
