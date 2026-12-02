import type { Context } from "../../../src/sdk/index.ts";
import { resolvePhiLocale } from "./card-i18n.ts";
import { isCloudSyncToken } from "./cloud-sync.ts";
import { getNotes } from "./notes.ts";
import { type ProgressFilter, progressSnap, targetsSnap } from "./snapshot.ts";
import { needSave } from "./util.ts";

export async function sendSnapshot(
	ctx: Context,
	view: "progress" | "targets",
	filter: ProgressFilter = {},
	caption?: string,
) {
	const [got, notes] = await Promise.all([
		needSave(ctx),
		getNotes(ctx.db, ctx.userId),
	]);
	if (!got) return;
	const locale = resolvePhiLocale(notes.locale, ctx.locale);
	const snap =
		view === "progress"
			? progressSnap(got.rt, got.save, locale, filter)
			: await targetsSnap(got.rt, got.save, locale);
	const img = await ctx.render(
		snap.id,
		snap.data as unknown as Record<string, unknown>,
		{ height: snap.height, badge: isCloudSyncToken(got.save.session) },
	);
	await ctx.reply({
		content: caption,
		files: [{ name: `${view}.${img.ext}`, data: img.bytes }],
	});
}
