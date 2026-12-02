export type Permission = "all" | "admin" | "owner";

type CommandOption = {
	name: string;
	description: string;
	type?:
		| "string"
		| "integer"
		| "number"
		| "boolean"
		| "user"
		| "channel"
		| "attachment";
	required?: boolean;
	autocomplete?: boolean;
	choices?: { name: string; value: string | number }[];
};

type ReplyFile = {
	name: string;
	data: Uint8Array | Buffer;
};

export type ReplyPayload = {
	content?: string;
	ephemeral?: boolean;
	files?: ReplyFile[];
};

export type EncodedImage = {
	bytes: Buffer;
	mime: string;
	ext: string;
};

export type RenderedImage = EncodedImage & {
	width: number;
	height: number;
	alternates?: EncodedImage[];
	missingImages?: string[];
	timings?: {
		htmlMs?: number;
		assetsMs?: number;
		measureMs?: number;
		rasterMs?: number;
		encodeMs?: number;
		paintMs?: number;
		heightCache?: "hit" | "miss";
	};
};

export type RenderFormat = "png" | "jpeg" | "webp";

export type RenderEncoding = {
	format: RenderFormat;
	quality?: number;
	effort?: number;
};

export function formatMime(format: RenderFormat): string {
	return format === "jpeg"
		? "image/jpeg"
		: format === "webp"
			? "image/webp"
			: "image/png";
}

export function formatExt(format: RenderFormat): string {
	return format === "jpeg" ? "jpg" : format;
}

type TemplateHelpers = {
	compileArt: (page: string, data: Record<string, unknown>) => string;
	resources: string;
};

export type TemplateDefinition = {
	id: string;
	width?: number;
	height?: number;
	format?: RenderFormat;
	quality?: number;
	/** Device-pixel ceiling for `high` paint quality (default: the engine's 2×). */
	maxRatio?: number;
	badgeSide?: "left" | "right";
	html: (
		data: Record<string, unknown>,
		helpers: TemplateHelpers,
	) => string | Promise<string>;
};

/** Per-render knobs shared with the WebUI engine (see src/render/engine.ts). */
export type RenderOptions = {
	/** Reuse the measured card height across renders of the same card shape. */
	heightKey?: string;
	height?: number;
	paintQuality?: "high" | "fast";
	encoding?: RenderEncoding;
	alternates?: RenderEncoding[];
	/** Abort to stop the render at its next stage and free its raster-lock slot */
	signal?: AbortSignal;
	badge?: boolean;
};

export type Kv = {
	get: (key: string) => Promise<string | undefined>;
	set: (key: string, value: string, ttlMs?: number) => Promise<void>;
	/** Only on the host-wrapped `db` (commands, contexts); the shared KV facade omits it. */
	setNx?: (key: string, value: string, ttlMs?: number) => Promise<boolean>;
	del: (key: string) => Promise<void>;
	keys: (prefix?: string) => Promise<string[]>;
	ping: () => Promise<string>;
	close: () => Promise<void>;
};

type ModalField = {
	id: string;
	label: string;
	style?: "short" | "paragraph";
	placeholder?: string;
	required?: boolean;
	minLength?: number;
	maxLength?: number;
};

export type ModalSpec = {
	customId: string;
	title: string;
	fields: ModalField[];
};

export type CollectOptions = {
	timeoutMs?: number;
	max?: number;
	filter?: (content: string) => boolean;
};

export type CommandDefinition = {
	name?: string;
	description: string;
	options?: CommandOption[];
	permission?: Permission;
	modal?: boolean;
	ephemeral?: boolean;
	execute: (
		ctx: Context,
		options: Record<string, unknown>,
	) => Promise<void> | void;
	autocomplete?: (
		ctx: Context,
		focused: string,
		options: Record<string, unknown>,
	) =>
		| Promise<{ name: string; value: string }[]>
		| { name: string; value: string }[];
};

export type PluginDefinition = {
	name: string;
	description?: string;
	setup?: (app: App) => Promise<void> | void;
};

export type Context = {
	userId: string;
	guildId?: string;
	channelId?: string;
	locale?: string;
	isOwner: boolean;
	isAdmin: boolean;
	db: Kv;
	reply: (payload: ReplyPayload | string) => Promise<void>;
	defer: (ephemeral?: boolean) => Promise<void>;
	showModal: (spec: ModalSpec) => Promise<Record<string, string> | undefined>;
	collect: (opts?: CollectOptions) => Promise<string | undefined>;
	render: (
		id: string,
		data?: Record<string, unknown>,
		opts?: RenderOptions,
	) => Promise<RenderedImage>;
	service: <T = unknown>(name: string) => T;
	config: AppConfig;
};

export type FontEntry = {
	name: string;
	data: Buffer;
	weight?: number;
	style?: "normal" | "italic";
	generic?: "sans-serif" | "serif" | "monospace" | "system-ui";
};

export type AppConfig = {
	discord: {
		token: string;
		clientId: string;
		guildId: string;
		adminGuildId: string;
		shards: number | "auto";
		shardProcesses: boolean;
	};
	admins: string[];
	owners: string[];
	kv: { accountId: string; namespaceId: string; apiToken: string };
	/** Card images (jackets, avatars, icons) and catalog files live in this R2 bucket (filled by ../ill-sync). */
	r2: {
		bucket: string;
		publicBase: string;
		accessKeyId?: string;
		secretAccessKey?: string;
		s3Endpoint?: string;
	};
	paths: { data: string; plugins: string; phiResources: string };
	render: {
		format: RenderFormat;
		quality: number;
		width: number;
		scale: number;
	};
};

export type App = {
	config: AppConfig;
	root: string;
	db: Kv;
	command: (
		def: CommandDefinition & { plugin?: string; path?: string },
	) => void;
	template: (def: TemplateDefinition) => void;
	service: (name: string, value: unknown) => void;
	getService: <T = unknown>(name: string) => T;
	fonts: {
		register: (entry: FontEntry) => void;
		fromDir: (dir: string, map?: Record<string, string>) => Promise<void>;
	};
	render: (
		id: string,
		data?: Record<string, unknown>,
		opts?: RenderOptions,
	) => Promise<RenderedImage>;
	renderHtml: (
		html: string,
		opts?: Partial<TemplateDefinition>,
	) => Promise<RenderedImage>;
	compile: (id: string, data?: Record<string, unknown>) => Promise<string>;
	close: () => Promise<void>;
};

export const PLUGIN = Symbol.for("discord.plugin");
export const COMMAND = Symbol.for("discord.command");
export const TEMPLATE = Symbol.for("discord.template");

export function definePlugin(def: PluginDefinition): PluginDefinition {
	return Object.assign(def, { [PLUGIN]: true });
}

export function defineCommand(def: CommandDefinition): CommandDefinition {
	return Object.assign(def, { [COMMAND]: true });
}

export function defineTemplate(def: TemplateDefinition): TemplateDefinition {
	return Object.assign(def, { [TEMPLATE]: true });
}
