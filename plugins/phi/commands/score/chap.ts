import { defineCommand } from "../../../../src/sdk/index.ts";
import { JARO_PUNCT, jaroWinkler } from "../../lib/jaro.ts";
import { sendSnapshot } from "../../lib/send-snapshot.ts";
import { isBanned, phiRt } from "../../lib/util.ts";

function fold(s: string) {
	return s.replace(JARO_PUNCT, "").toLowerCase();
}

function matchChapter(query: string, nicks: Record<string, string[]>): string {
	const q = fold(query).slice(0, 128);
	if (!q) return query;
	let best = 0.85;
	let hit = query;
	for (const [alias, chaps] of Object.entries(nicks)) {
		const score = jaroWinkler(q, fold(alias));
		if (score >= best && chaps[0]) {
			best = score;
			hit = chaps[0];
			if (score === 1) break;
		}
	}
	return hit;
}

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
			? matchChapter(msg, rt.getInfo.chapNick)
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
