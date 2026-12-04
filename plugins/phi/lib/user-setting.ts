import type { PhiLocale } from "./card-i18n.ts";
import {
	CARD_STYLES,
	DEFAULT_CARD_STYLE,
	type StyledKind,
} from "./card-styles.ts";
import {
	b30AvgKindOf,
	rankBandShowOf,
	rankScopeOf,
	type UserNotes,
} from "./notes.ts";

/** `[n]` index → value */
export const SETTING_VALUES = {
	avgkind: ["all", "top", "rank", "none"],
	avgcolor: ["red", "gold", "blue", "green"],
	rankscope: ["all", "band", "both"],
	rankshow: ["place", "percent"],
} as const;

const COPY = {
	en: {
		title: "Settings",
		lang: "Language",
		langOpt: { en: "English", zh: "中文", ja: "日本語" },
		theme: "Theme",
		themeOpt: { default: "Default", star: "Starlight" },
		avgKind: "Peer badge",
		avgKindOpt: {
			all: "[0] Average",
			top: "[1] Top %",
			rank: "[2] Rank",
			none: "[3] Off",
		},
		avgColor: "Badge color",
		avgColorOpt: {
			red: "[0] Red",
			gold: "[1] Gold",
			blue: "[2] Blue",
			green: "[3] Green",
		},
		rankScope: "Ranked among",
		rankScopeOpt: {
			all: "[0] All records",
			band: "[1] ±0.05 RKS",
			both: "[2] Both",
		},
		rankShow: "±0.05 badge shows",
		rankShowOpt: { place: "[0] #Place / players", percent: "[1] Top %" },
		peerWait: "Slow lookups",
		peerWaitOpt: { true: "[0] Wait for every badge", false: "[1] Don't wait" },
		api: "External lookups",
		analysis: "B30 analysis",
		stddevExcludeP3: "Exclude P3 from SD",
		tag: "Tag profile",
		stats: "Clear / FC / AP counts",
		on: "[0] On",
		off: "[1] Off",
		background: "Background",
		backgroundRandom: "[0] Random",
		layout: "Layouts",
		kinds: {
			b30: "B30",
			x30: "x30",
			fc30: "fc30",
			ct30: "ct30",
			hisb30: "History",
			info: "Info",
		},
		styles: {
			classic: "Classic",
			table: "Table",
			portrait: "Phone",
			timeline: "Timeline",
			summary: "Summary",
		},
	},
	zh: {
		title: "设置",
		lang: "语言",
		langOpt: { en: "English", zh: "中文", ja: "日本語" },
		theme: "主题",
		themeOpt: { default: "默认", star: "星空" },
		avgKind: "对比标记",
		avgKindOpt: {
			all: "[0]平均",
			top: "[1]前百分比",
			rank: "[2]排名",
			none: "[3]关闭",
		},
		avgColor: "标记颜色",
		avgColorOpt: {
			red: "[0]红",
			gold: "[1]金",
			blue: "[2]蓝",
			green: "[3]绿",
		},
		rankScope: "排名范围",
		rankScopeOpt: {
			all: "[0]全部记录",
			band: "[1]±0.05 RKS",
			both: "[2]两者",
		},
		rankShow: "±0.05 标记显示",
		rankShowOpt: { place: "[0]#名次 / 人数", percent: "[1]前百分比" },
		peerWait: "查询较慢时",
		peerWaitOpt: { true: "[0]等待全部标记", false: "[1]不等待" },
		api: "外部接口",
		analysis: "B30 分析",
		stddevExcludeP3: "标准差排除 P3",
		tag: "标签分析",
		stats: "完成 / FC / AP 数量",
		on: "[0]开",
		off: "[1]关",
		background: "背景",
		backgroundRandom: "[0]随机",
		layout: "版式",
		kinds: {
			b30: "B30",
			x30: "x30",
			fc30: "fc30",
			ct30: "越30",
			hisb30: "历史",
			info: "信息",
		},
		styles: {
			classic: "经典",
			table: "表格",
			portrait: "手机竖版",
			timeline: "时间线",
			summary: "摘要",
		},
	},
	ja: {
		title: "設定",
		lang: "言語",
		langOpt: { en: "English", zh: "中文", ja: "日本語" },
		theme: "テーマ",
		themeOpt: { default: "デフォルト", star: "星空" },
		avgKind: "比較バッジ",
		avgKindOpt: {
			all: "[0] 平均",
			top: "[1] 上位 %",
			rank: "[2] 順位",
			none: "[3] オフ",
		},
		avgColor: "バッジの色",
		avgColorOpt: {
			red: "[0] 赤",
			gold: "[1] 金",
			blue: "[2] 青",
			green: "[3] 緑",
		},
		rankScope: "順位の母集団",
		rankScopeOpt: {
			all: "[0] 全記録",
			band: "[1] ±0.05 RKS",
			both: "[2] 両方",
		},
		rankShow: "±0.05 バッジの表示",
		rankShowOpt: { place: "[0] #順位 / 人数", percent: "[1] 上位 %" },
		peerWait: "照会が遅いとき",
		peerWaitOpt: { true: "[0] すべてのバッジを待つ", false: "[1] 待たない" },
		api: "外部照会",
		analysis: "B30 分析",
		stddevExcludeP3: "標準偏差から P3 を除外",
		tag: "タグ分析",
		stats: "クリア / FC / AP の数",
		on: "[0] オン",
		off: "[1] オフ",
		background: "背景",
		backgroundRandom: "[0] ランダム",
		layout: "レイアウト",
		kinds: {
			b30: "B30",
			x30: "x30",
			fc30: "fc30",
			ct30: "ct30",
			hisb30: "履歴",
			info: "情報",
		},
		styles: {
			classic: "クラシック",
			table: "テーブル",
			portrait: "スマホ縦",
			timeline: "タイムライン",
			summary: "サマリー",
		},
	},
} as const;

export function userSettingText(
	notes: UserNotes,
	locale: PhiLocale,
	backgroundSong?: string,
): string {
	const c = COPY[locale] ?? COPY.en;
	const lang = notes.locale || locale;
	const theme = notes.theme || "default";
	const onOff = (on: boolean) => (on ? c.on : c.off);
	const layouts = (Object.keys(CARD_STYLES) as StyledKind[])
		.map((kind) => {
			const style = notes.cardStyle?.[kind] ?? DEFAULT_CARD_STYLE;
			return style === DEFAULT_CARD_STYLE
				? ""
				: `${c.kinds[kind]} · ${c.styles[style]}`;
		})
		.filter(Boolean);
	const rows: [string, string][] = [
		[c.lang, c.langOpt[lang] ?? lang],
		[c.theme, c.themeOpt[theme as keyof typeof c.themeOpt] ?? theme],
		[c.avgKind, c.avgKindOpt[b30AvgKindOf(notes)]],
		[c.avgColor, c.avgColorOpt[notes.b30AvgColor || "blue"]],
		[c.rankScope, c.rankScopeOpt[rankScopeOf(notes)]],
		[c.rankShow, c.rankShowOpt[rankBandShowOf(notes)]],
		[c.peerWait, c.peerWaitOpt[notes.peerWait === true ? "true" : "false"]],
		[c.api, onOff(notes.allowApiUsage !== false)],
		[c.analysis, onOff(notes.showB30Analysis !== false)],
		[c.stddevExcludeP3, onOff(notes.stddevExcludeP3 === true)],
		[c.tag, onOff(notes.showTagAnalysis !== false)],
		[c.stats, onOff(notes.showRecordStats !== false)],
		[c.background, backgroundSong || c.backgroundRandom],
		[c.layout, layouts.join(" · ") || c.styles.classic],
	];
	return [
		`**${c.title}**`,
		...rows.map(([label, val]) => `${label}: **${val}**`),
	].join("\n");
}
