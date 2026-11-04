import { defineCommand } from "../../../src/sdk/index.ts";
import {
	isPhiLocale,
	type PhiLocale,
	parsePhiLocale,
	resolvePhiLocale,
} from "../lib/card-i18n.ts";
import { getNotes, setUserLocale } from "../lib/notes.ts";
import { isBanned } from "../lib/util.ts";

const CURRENT: Record<PhiLocale, string> = {
	en: "Language is **English**. Use `/phi language` to switch to 中文 or 日本語. Shared with the web UI and all cards.",
	zh: "当前语言：**中文**。用 `/phi language` 切换为 English 或 日本語。网页和出图共用这个设置。",
	ja: "現在の言語：**日本語**。`/phi language` で English や 中文 に切り替えられます。Web サイトとすべての画像で共通の設定です。",
};

const SET: Record<PhiLocale, string> = {
	en: "Language set to English. The web UI and every card will use this.",
	zh: "已设为中文。网页和所有成绩图都会使用这个语言。",
	ja: "日本語に設定しました。Web サイトとすべての画像でこの言語を使います。",
};

export default defineCommand({
	description: "Language for the web UI and every rendered card (en / zh / ja)",
	options: [
		{
			name: "language",
			description: "English, 中文 or 日本語. Omit to see the current value.",
			type: "string",
			choices: [
				{ name: "English", value: "en" },
				{ name: "中文", value: "zh" },
				{ name: "日本語", value: "ja" },
			],
		},
	],
	async execute(ctx, options) {
		if (await isBanned(ctx, "setting")) return;
		const notes = await getNotes(ctx.db, ctx.userId);
		const current = resolvePhiLocale(notes.locale, ctx.locale);
		const raw = String(options.language || "");
		if (!raw) {
			await ctx.reply({ content: CURRENT[current], ephemeral: true });
			return;
		}
		const next = parsePhiLocale(raw);
		if (!next || !isPhiLocale(next)) {
			await ctx.reply({
				content: "Language must be English, 中文 or 日本語.",
				ephemeral: true,
			});
			return;
		}
		await setUserLocale(ctx.db, ctx.userId, next);
		await ctx.reply({ content: SET[next], ephemeral: true });
	},
});
