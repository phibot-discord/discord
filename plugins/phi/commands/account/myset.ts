import { defineCommand } from "../../../../src/sdk/index.ts";
import { parsePhiLocale, resolvePhiLocale } from "../../lib/card-i18n.ts";
import { knownBackground } from "../../lib/catalog.ts";
import {
	getNotes,
	type NotesPatch,
	patchNotes,
	setUserLocale,
} from "../../lib/notes.ts";
import { SETTING_VALUES, userSettingText } from "../../lib/user-setting.ts";
import { isBanned, phiCatalog, resolveSong } from "../../lib/util.ts";

const FIELDS = [
	"lang",
	"theme",
	"avgkind",
	"avgcolor",
	"rankscope",
	"rankshow",
	"peerwait",
	"api",
	"analysis",
	"tags",
	"stats",
	"stddevp3",
	"quality",
	"background",
] as const;

function pick<T extends string>(
	list: readonly T[],
	raw: string,
): T | undefined {
	const v = raw.trim().toLowerCase();
	if (/^\d+$/.test(v)) return list[Number(v)];
	return list.find((x) => x.toLowerCase() === v);
}

function onOff(raw: string): boolean | undefined {
	const v = raw.trim().toLowerCase();
	if (["0", "on", "true", "yes"].includes(v)) return true;
	if (["1", "off", "false", "no"].includes(v)) return false;
	return undefined;
}

export default defineCommand({
	description:
		"Personal card settings (language, theme, peer badges, quality, background…)",
	options: [
		{
			name: "field",
			description: "Setting name (omit to view)",
			type: "string",
			choices: FIELDS.map((f) => ({ name: f, value: f })),
		},
		{
			name: "value",
			description: "Value, or its index in the list",
			type: "string",
		},
	],
	async execute(ctx, options) {
		if (await isBanned(ctx, "setting")) return;
		const notes = await getNotes(ctx.db, ctx.userId);
		const locale = resolvePhiLocale(notes.locale, ctx.locale);
		const catalog = phiCatalog(ctx);
		const field = String(options.field || "") as (typeof FIELDS)[number] | "";
		const value = String(options.value ?? "").trim();
		if (!field) {
			const bg = knownBackground(notes.cardBackground);
			await ctx.reply({
				content: userSettingText(
					notes,
					locale,
					bg ? catalog.info(bg)?.song || bg : undefined,
				),
				ephemeral: true,
			});
			return;
		}
		if (!value) {
			await ctx.reply({
				content: "Pass `value` as well, or omit `field` to view.",
				ephemeral: true,
			});
			return;
		}
		const invalid = (allowed: string) =>
			ctx.reply({
				content: `\`${field}\` must be ${allowed}.`,
				ephemeral: true,
			});
		const bool = onOff(value);
		let shown = value;
		const patch: NotesPatch = {};
		switch (field) {
			case "lang": {
				const next = parsePhiLocale(pick(["en", "zh", "ja"], value) || value);
				if (!next) return invalid("`en`, `zh` or `ja`");
				await setUserLocale(ctx.db, ctx.userId, next);
				await ctx.reply({
					content: {
						en: "Language set to English. The web UI and cards will use this.",
						zh: "已设为中文。网页和成绩图都会使用这个语言。",
						ja: "日本語に設定しました。Web サイトと画像でこの言語を使います。",
					}[next],
					ephemeral: true,
				});
				return;
			}
			case "theme":
				patch.theme = pick(["default", "snow", "star", "dss2"], value) || value;
				shown = patch.theme;
				break;
			case "avgkind": {
				const kind = pick(SETTING_VALUES.avgkind, value);
				if (!kind)
					return invalid(
						SETTING_VALUES.avgkind.map((v) => `\`${v}\``).join(" / "),
					);
				patch.b30AvgKind = kind;
				shown = kind;
				break;
			}
			case "avgcolor": {
				const color = pick(SETTING_VALUES.avgcolor, value);
				if (!color)
					return invalid(
						SETTING_VALUES.avgcolor.map((v) => `\`${v}\``).join(" / "),
					);
				patch.b30AvgColor = color;
				shown = color;
				break;
			}
			case "rankscope": {
				const scope = pick(SETTING_VALUES.rankscope, value);
				if (!scope)
					return invalid(
						SETTING_VALUES.rankscope.map((v) => `\`${v}\``).join(" / "),
					);
				patch.rankScope = scope;
				shown = scope;
				break;
			}
			case "rankshow": {
				const show = pick(SETTING_VALUES.rankshow, value);
				if (!show)
					return invalid(
						SETTING_VALUES.rankshow.map((v) => `\`${v}\``).join(" / "),
					);
				patch.rankBandShow = show;
				shown = show;
				break;
			}
			case "quality": {
				const quality = pick(SETTING_VALUES.quality, value);
				if (!quality)
					return invalid(
						SETTING_VALUES.quality.map((v) => `\`${v}\``).join(" / "),
					);
				patch.cardQuality = quality;
				shown = quality;
				break;
			}
			case "background": {
				if (["0", "random", "none", "off"].includes(value.toLowerCase())) {
					patch.cardBackground = "";
					shown = "random";
					break;
				}
				const hit = resolveSong(catalog, value);
				const id = knownBackground(hit?.id);
				if (!hit || !id) {
					await ctx.reply({
						content: `No song illustration matching \`${value}\`.`,
						ephemeral: true,
					});
					return;
				}
				patch.cardBackground = id;
				shown = hit.song.song;
				break;
			}
			default: {
				if (bool == null) return invalid("`0` / `on` or `1` / `off`");
				if (field === "peerwait") patch.peerWait = bool;
				else if (field === "api") patch.allowApiUsage = bool;
				else if (field === "analysis") patch.showB30Analysis = bool;
				else if (field === "tags") patch.showTagAnalysis = bool;
				else if (field === "stats") patch.showRecordStats = bool;
				else if (field === "stddevp3") patch.stddevExcludeP3 = bool;
				shown = bool ? "on" : "off";
			}
		}
		await patchNotes(ctx.db, ctx.userId, patch);
		await ctx.reply({
			content: `Updated **${field}** → ${shown}. Shared with the web UI.`,
			ephemeral: true,
		});
	},
});
