import { homedir } from "node:os";
import { cfFetch } from "../../../../src/cf-fetch.ts";
import { mirrorJackets } from "../../../../src/ill-mirror.ts";
import { logger } from "../../../../src/logger.ts";
import { illDir } from "../../../../src/paths.ts";
import {
	listR2Objects,
	publicObjectUrl,
	r2Config,
} from "../../../../src/r2.ts";
import { defineCommand } from "../../../../src/sdk/index.ts";

function publicText(s: string, hide: string[] = []) {
	let out = s;
	for (const p of hide) {
		if (p) out = out.replaceAll(p, "");
	}
	return out
		.replaceAll(homedir(), "~")
		.replace(/\/Users\/[^\s"'`]+/g, "~")
		.replace(/\/home\/[^\s"'`]+/g, "~")
		.replace(/\s{2,}/g, " ")
		.trim()
		.slice(0, 1800);
}

const MB = 1024 * 1024;

export default defineCommand({
	description:
		"Mirror the site's chart illustrations from R2 into the bot's local jacket folder",
	permission: "owner",
	ephemeral: true,
	async execute(ctx) {
		const cfg = r2Config();
		const dest = illDir();
		try {
			if (!cfg.publicBase) throw new Error("r2.publicBase is not configured");
			await ctx.reply({
				content:
					"Mirroring chart illustrations from R2. Progress is in the bot log.",
				ephemeral: true,
			});
			logger.info(`mirroring ${cfg.prefix}/ into the local jacket folder`);
			let logged = 0;
			const result = await mirrorJackets(dest, cfg.prefix || "original_ill", {
				list: (prefix) => listR2Objects(prefix, cfg),
				download: async (item) => {
					const url = publicObjectUrl(item.key, cfg);
					if (!url) return undefined;
					const res = await cfFetch(
						item.etag ? `${url}?v=${encodeURIComponent(item.etag)}` : url,
					);
					if (res.ok) return Buffer.from(await res.arrayBuffer());
					await res.body?.cancel().catch(() => undefined);
					return undefined;
				},
				onProgress: (done, total) => {
					if (done === total || done - logged >= 100) {
						logged = done;
						logger.info(`jacket mirror ${done}/${total}`);
					}
				},
			});
			const summary = `Jackets mirrored from R2: ${result.listed} files, ${result.downloaded} downloaded (${(result.bytes / MB).toFixed(0)} MB), ${result.kept} already current, ${result.removed} local files removed${result.failed.length ? `, ${result.failed.length} failed` : ""}.`;
			if (result.failed.length)
				logger.warn(
					`jacket mirror failed: ${result.failed.slice(0, 10).join(", ")}`,
				);
			logger.ok(summary);
			await ctx.reply({ content: summary, ephemeral: true });
		} catch (err) {
			const msg = publicText(String(err instanceof Error ? err.message : err), [
				dest,
				process.cwd(),
				homedir(),
			]);
			logger.error("downill failed", msg);
			await ctx.reply({
				content: msg || "Mirror failed. See the bot log.",
				ephemeral: true,
			});
		}
	},
});
