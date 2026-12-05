import {
	type CardSlot,
	cacheKey,
	cardEtag,
	readCachedHeight,
	readCachedPng,
	writeCachedHeight,
	writeCachedPng,
} from "../../../src/cache.ts";
import {
	CARD_DISPLAY,
	cardCacheInput,
	cardCacheParts,
	cardEncodingPart,
	cardSlot,
	getCardEpoch,
	RENDER_VERSION,
} from "../../../src/card-image-cache.ts";
import {
	type CardKind,
	cardCacheKind,
	clampCount,
	parseSongLevel,
	type SongLevel,
} from "../../../src/card-kinds.ts";
import { heightInputs } from "../../../src/card-paint-plan.ts";
import { prefetchIlls } from "../../../src/ill.ts";
import type { KvStore } from "../../../src/kv.ts";
import { logger } from "../../../src/logger.ts";
import {
	r2ErrorSince,
	r2WriteReady,
	withR2ErrorScope,
} from "../../../src/r2.ts";
import { withTimeout } from "../../../src/render-lock.ts";
import {
	type Context,
	formatExt,
	type RenderEncoding,
	type RenderedImage,
} from "../../../src/sdk/index.ts";
import { loadedLevelsRevision } from "../../../src/song-info.ts";
import { type PhiLocale, resolvePhiLocale } from "./card-i18n.ts";
import {
	CARD_STYLES,
	type CardStyle,
	cardStyleTemplate,
	isStyledKind,
	parseCardStyle,
	type StyledKind,
} from "./card-styles.ts";
import { b19Card, infoCard } from "./cards.ts";
import { knownBackground } from "./catalog.ts";
import { isCloudSyncToken } from "./cloud-sync.ts";
import { fCompute } from "./fcompute.ts";
import {
	buildUpdateCard,
	loadHisb30Snaps,
	loadSaveHistory,
	updateCardImages,
} from "./history.ts";
import { getNotes, type UserNotes } from "./notes.ts";
import type { PhiRuntime } from "./runtime.ts";
import type { Save } from "./save.ts";
import { saveIdentity } from "./saves.ts";
import { buildSongCard } from "./song-card.ts";
import { needSave, phiCatalog } from "./util.ts";

export const POSTED_IMAGE = {
	format: "jpeg",
	quality: 95,
} as const satisfies RenderEncoding;

/** Same budgets as the WebUI card route (src/server/cards.ts) */
const DATA_TIMEOUT_MS = 75_000;
const RENDER_TIMEOUT_MS = 45_000;
/** "Wait for every badge" (notes.peerWait): peer badges may take until this long after the command began */
const PEER_WAIT_MS = 60_000;

/** Same names as the WebUI's layout picker */
export const STYLE_NAMES: Record<CardStyle, string> = {
	classic: "Classic",
	table: "Table",
	portrait: "Phone",
	timeline: "Timeline",
	summary: "Summary",
};

export function styleChoices(kind: StyledKind) {
	return CARD_STYLES[kind].map((s) => ({
		name: STYLE_NAMES[s],
		value: s as string,
	}));
}

export const STYLE_OPTION_DESC =
	"Layout for this card (default: your saved one, see /phi layout)";

export type SendCardOpts = {
	/** Layout for this card only; otherwise the user's saved layout (shared with the WebUI) */
	style?: string;
	count?: number;
	/** Per-song card: catalog chart id and level */
	chart?: string;
	level?: string;
	/** Text sent with the image; `data` is the card data, absent on a cache hit */
	caption?: string | ((data?: Record<string, unknown>) => string | undefined);
	/** Attachment name without the extension (default: the kind) */
	filename?: string;
	/** A save the caller already refreshed (`/phi account update`) */
	got?: { rt: PhiRuntime; save: Save };
	notes?: UserNotes;
	accMin?: number;
};

type Prep = {
	ctx: Context;
	rt: PhiRuntime;
	save: Save;
	kind: CardKind;
	notes: UserNotes;
	locale: PhiLocale;
	nnum: number;
	tagOn: boolean;
	statsOn: boolean;
	sdExcludeP3: boolean;
	style: CardStyle;
	song?: { chart: string; level: SongLevel };
	accMin?: number;
	key: string;
	heightId: string;
	slot: CardSlot;
	display: { key: string; slot: CardSlot };
	started: number;
};

type Built = {
	templateId: string;
	/** The kind's original layout, used if the chosen one fails to render */
	classicTemplateId: string;
	data: Record<string, unknown>;
};

type Painted = {
	bytes: Buffer;
	ext: string;
	/** Built with missing phib19.top data or with the classic layout after the chosen one failed: never cached */
	partial?: boolean;
	fellBack?: boolean;
	data?: Record<string, unknown>;
};

const NOTES = {
	en: {
		partial:
			"Some phib19.top data was too slow and is missing from this card. Run the command again in a bit to fill it in.",
		fellBack: "Couldn't draw this layout, so the classic one is shown.",
		noChart: "No chart found for that song.",
		failed: "Couldn't draw this card. Try again in a moment.",
	},
	zh: {
		partial:
			"部分 phib19.top 数据响应过慢，未显示在此图中。稍后再次使用该命令即可补全。",
		fellBack: "该版式绘制失败，已改用经典版式。",
		noChart: "没有找到这首歌的谱面。",
		failed: "成绩图绘制失败，请稍后再试。",
	},
	ja: {
		partial:
			"phib19.top の一部のデータが間に合わず、このカードには含まれていません。しばらくしてからもう一度コマンドを実行すると補完されます。",
		fellBack:
			"このレイアウトを描画できなかったため、クラシック版を表示しています。",
		noChart: "その曲の譜面が見つかりませんでした。",
		failed:
			"このカードを描画できませんでした。しばらくしてからもう一度お試しください。",
	},
} satisfies Record<PhiLocale, unknown>;

/**
 * Sends a WebUI card kind through the finished-card cache the WebUI shares (memory → R2 → KV,
 * same key inputs as src/server/cards.ts): a card either side already painted for this save and
 * these settings is sent as-is; otherwise it is painted once, with the height from last time
 */
export async function sendCard(
	ctx: Context,
	kind: CardKind,
	opts: SendCardOpts = {},
) {
	const started = performance.now();
	const store = ctx.service<KvStore>("kv");
	const [got, loaded, epoch] = await Promise.all([
		opts.got ?? needSave(ctx),
		opts.notes ?? getNotes(ctx.db, ctx.userId),
		getCardEpoch(store, ctx.userId),
	]);
	if (!got) return;
	const notes = {
		...loaded,
		cardBackground: knownBackground(loaded.cardBackground) || undefined,
	};
	const locale = resolvePhiLocale(notes.locale, ctx.locale);
	const copy = NOTES[locale];
	const style = parseCardStyle(
		kind,
		opts.style ?? (isStyledKind(kind) ? notes.cardStyle?.[kind] : undefined),
	);
	const nnum = clampCount(String(opts.count ?? 33));
	const tagOn = notes.showTagAnalysis !== false;
	const statsOn = notes.showRecordStats !== false;
	const sdExcludeP3 = kind === "b30" && notes.stddevExcludeP3 === true;
	const song =
		kind === "song"
			? {
					chart: String(opts.chart || "").trim(),
					level: parseSongLevel(opts.level),
				}
			: undefined;
	if (song && !song.chart) {
		await ctx.reply({ content: copy.noChart, ephemeral: true });
		return;
	}
	const input = cardCacheInput({
		kind: cardCacheKind(kind),
		userId: ctx.userId,
		saveRevision: saveIdentity(got.save.saveInfo),
		locale,
		epoch,
		count: nnum,
		notes,
		tagOn,
		statsOn,
		sdExcludeP3,
		style,
		// Leaderboard numbers drift without a save change: re-render a song card daily
		extra: song
			? `song:${song.chart}:${song.level}:${fCompute.formatDate(new Date(), "YYYY-MM-DD")}`
			: opts.accMin != null
				? `acc:${opts.accMin}`
				: undefined,
		levels: loadedLevelsRevision(),
		source: isCloudSyncToken(got.save.session) ? "phibot" : undefined,
	});
	const prep: Prep = {
		ctx,
		rt: got.rt,
		save: got.save,
		kind,
		notes,
		locale,
		nnum,
		tagOn,
		statsOn,
		sdExcludeP3,
		style,
		song,
		accMin: opts.accMin,
		key: cacheKey(
			cardCacheKind(kind),
			ctx.userId,
			cardEtag(cardCacheParts(input, cardEncodingPart(POSTED_IMAGE))),
		),
		heightId: cardEtag(cardCacheParts(input, "height")),
		slot: cardSlot(input, POSTED_IMAGE),
		display: {
			key: cacheKey(
				cardCacheKind(kind),
				ctx.userId,
				cardEtag(cardCacheParts(input, cardEncodingPart(CARD_DISPLAY))),
			),
			slot: cardSlot(input, CARD_DISPLAY),
		},
		started,
	};
	let out: Painted | string;
	try {
		out = await sharedCard(prep);
	} catch (err) {
		logger.error(`render ${kind}: ${err instanceof Error ? err.message : err}`);
		await ctx.reply({ content: copy.failed, ephemeral: true });
		return;
	}
	if (typeof out === "string") {
		await ctx.reply({ content: out, ephemeral: true });
		return;
	}
	const caption =
		typeof opts.caption === "function" ? opts.caption(out.data) : opts.caption;
	const content = [
		caption,
		out.fellBack ? copy.fellBack : out.partial ? copy.partial : undefined,
	]
		.filter(Boolean)
		.join("\n");
	await ctx.reply({
		content: content || undefined,
		files: [{ name: `${opts.filename || kind}.${out.ext}`, data: out.bytes }],
	});
}

/** Identical cards being painted now (a double-click, two users sharing nothing but a retry) */
const inflight = new Map<string, Promise<Painted | string>>();

async function sharedCard(prep: Prep): Promise<Painted | string> {
	// Without R2 the bot keeps cards in memory only: big KV values are slow and count against KV quotas
	const durable = r2WriteReady();
	const hit = await readCachedPng(
		{ store: prep.ctx.service<KvStore>("kv") },
		prep.key,
		{ durable, slot: prep.slot },
	).catch((err) => {
		logger.warn(
			`card cache lookup failed, rendering: ${err instanceof Error ? err.message : err}`,
		);
		return undefined;
	});
	if (hit) {
		logger.info(
			`card cache hit ${prep.kind} ${RENDER_VERSION} ${hit.store} ${Math.round(performance.now() - prep.started)}ms`,
		);
		return { bytes: hit.bytes, ext: formatExt(POSTED_IMAGE.format) };
	}
	let job = inflight.get(prep.key);
	if (!job) {
		job = paintFreshCard(prep, durable).finally(() =>
			inflight.delete(prep.key),
		);
		inflight.set(prep.key, job);
	}
	return job;
}

async function paintFreshCard(
	prep: Prep,
	durable: boolean,
): Promise<Painted | string> {
	return withR2ErrorScope(async () => {
		logger.info(`card cache miss ${prep.kind} ${RENDER_VERSION}`);
		const store = prep.ctx.service<KvStore>("kv");
		// The stored height arrives while the card data is built; a slow KV read never delays the paint
		let height: number | undefined;
		readCachedHeight(store, prep.heightId).then(
			(h) => {
				height = h;
			},
			() => undefined,
		);
		const built = await withTimeout(
			buildCardData(prep),
			DATA_TIMEOUT_MS,
			`${prep.kind}-data`,
		);
		if (typeof built === "string") return built;
		const partial = built.data.renderPartial === true;
		const render = (
			id: string,
			heights: { heightKey?: string; height?: number },
		) =>
			withTimeout(
				prep.ctx.render(id, built.data, {
					encoding: POSTED_IMAGE,
					...(durable ? { alternates: [CARD_DISPLAY] } : {}),
					...heights,
					signal: AbortSignal.timeout(RENDER_TIMEOUT_MS),
					badge: isCloudSyncToken(prep.save.session),
				}),
				RENDER_TIMEOUT_MS,
				id,
			);
		let img: RenderedImage;
		let fellBack = false;
		try {
			img = await render(
				built.templateId,
				heightInputs(partial, prep.heightId, height),
			);
		} catch (err) {
			// A broken alternative layout must not cost the user their card
			if (built.templateId === built.classicTemplateId) throw err;
			logger.error(
				`render ${built.templateId} failed, using classic: ${err instanceof Error ? err.message : err}`,
			);
			fellBack = true;
			img = await render(
				built.classicTemplateId,
				heightInputs(partial, `${prep.heightId}:classic`, undefined),
			);
		}
		const transient =
			fellBack ||
			partial ||
			r2ErrorSince(prep.started) ||
			img.missingImages !== undefined;
		if (!transient) {
			const webp = img.alternates?.[0]?.bytes;
			await writeCachedPng({ store }, prep.key, img.bytes, {
				durable,
				slot: prep.slot,
				display: webp && { ...prep.display, bytes: webp },
			});
			if (!height && img.height > 64)
				await writeCachedHeight(store, prep.heightId, img.height);
		}
		logger.info(
			`card ${prep.kind} painted in ${Math.round(performance.now() - prep.started)}ms`,
		);
		return {
			bytes: img.bytes,
			ext: img.ext,
			partial,
			fellBack,
			data: built.data,
		};
	});
}

/** The card data per kind, as the WebUI builds it (src/server/cards.ts buildCardData) */
async function buildCardData(prep: Prep): Promise<Built | string> {
	const { ctx, rt, save, kind, notes, locale, style } = prep;
	const catalog = phiCatalog(ctx);
	if (kind === "b30" || kind === "x30" || kind === "fc30" || kind === "ct30") {
		const data = await b19Card(rt, save, ctx.db, ctx.userId, catalog, {
			nnum: prep.nnum,
			mode: kind,
			locale,
			showTagAnalysis: prep.tagOn,
			stddevExcludeP3: prep.sdExcludeP3,
			notes,
			peerDeadline:
				Date.now() + PEER_WAIT_MS - (performance.now() - prep.started),
			...(prep.accMin != null ? { accMin: prep.accMin } : {}),
		});
		return {
			templateId: cardStyleTemplate(kind, style) ?? "phi/b19/b19",
			classicTemplateId: "phi/b19/b19",
			data: {
				...data,
				hideRecordStats: !prep.statsOn,
				cardKind: kind,
				cardStyle: style,
			},
		};
	}
	if (kind === "song") {
		const built = await buildSongCard(rt, save, ctx.db, catalog, {
			chart: prep.song?.chart ?? "",
			level: prep.song?.level ?? "AT",
			locale,
			notes,
		});
		if ("error" in built) return NOTES[locale].noChart;
		return {
			templateId: built.templateId,
			classicTemplateId: built.templateId,
			data: {
				...built.data,
				theme: notes.theme || "default",
				locale,
				cardKind: kind,
			},
		};
	}
	if (kind === "info") {
		const data = await infoCard(rt, save, ctx.db, ctx.userId, catalog, {
			locale,
			notes,
		});
		return {
			templateId: cardStyleTemplate(kind, style) ?? "phi/userinfo/info-classic",
			classicTemplateId: "phi/userinfo/info-classic",
			data: { ...data, cardKind: kind, cardStyle: style },
		};
	}
	// hisb30: the update card (score history by save date)
	const [snaps, history] = await Promise.all([
		loadHisb30Snaps(ctx.db, ctx.userId),
		loadSaveHistory(rt, ctx.db, save.session || ""),
	]);
	const data = await buildUpdateCard(rt, save, catalog, history, notes, snaps, {
		locale,
	});
	const cardData = {
		...data,
		theme: notes.theme || "default",
		locale,
		cardKind: kind,
		cardStyle: style,
		// B30 snapshots ({t, rks, phi, b27}) for layouts that show entered / left charts
		hisb30Snaps: snaps,
	};
	// Jackets / grade icons start downloading while the template compiles
	prefetchIlls(updateCardImages(rt, cardData));
	return {
		templateId: cardStyleTemplate(kind, style) ?? "phi/update/update",
		classicTemplateId: "phi/update/update",
		data: cardData,
	};
}
