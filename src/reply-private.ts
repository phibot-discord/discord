import {
	type InteractionReplyOptions,
	MessageFlags,
	type RepliableInteraction,
} from "discord.js";

type PrivateTarget = Pick<
	RepliableInteraction,
	"editReply" | "followUp" | "deleteReply"
>;

export const PRIVATE_PLACEHOLDER = "…";

export function wantsPrivate(
	publicDefer: boolean,
	body: InteractionReplyOptions,
): boolean {
	return publicDefer && body.flags === MessageFlags.Ephemeral;
}

export async function replyPrivately(
	target: PrivateTarget,
	body: InteractionReplyOptions,
): Promise<void> {
	await target.editReply({ content: PRIVATE_PLACEHOLDER });
	await target.followUp({ ...body, flags: MessageFlags.Ephemeral });
	await target.deleteReply().catch(() => undefined);
}
