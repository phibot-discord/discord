import assert from "node:assert/strict";
import test from "node:test";
import { MessageFlags } from "discord.js";
import {
	PRIVATE_PLACEHOLDER,
	replyPrivately,
	wantsPrivate,
} from "./reply-private.ts";

type Call = [string, unknown];

function fakeTarget(
	opts: { followUpFails?: boolean; deleteFails?: boolean } = {},
) {
	const calls: Call[] = [];
	const target = {
		editReply: async (arg: unknown) => {
			calls.push(["editReply", arg]);
		},
		followUp: async (arg: unknown) => {
			calls.push(["followUp", arg]);
			if (opts.followUpFails) throw new Error("follow-up failed");
		},
		deleteReply: async (arg?: unknown) => {
			calls.push(["deleteReply", arg]);
			if (opts.deleteFails) throw new Error("delete failed");
		},
	};
	return { calls, target };
}

test("a private reply resolves the public placeholder, then follows up privately, then removes the placeholder", async () => {
	const { calls, target } = fakeTarget();
	await replyPrivately(target as never, { content: "x" });
	assert.deepEqual(
		calls.map((c) => c[0]),
		["editReply", "followUp", "deleteReply"],
	);
	assert.deepEqual(calls[0]?.[1], { content: PRIVATE_PLACEHOLDER });
	const follow = calls[1]?.[1] as { content?: string; flags?: unknown };
	assert.equal(follow.content, "x");
	assert.equal(follow.flags, MessageFlags.Ephemeral);
});

test("files travel with the private follow-up", async () => {
	const { calls, target } = fakeTarget();
	const files = [{ attachment: Buffer.from("png"), name: "qr.png" }];
	await replyPrivately(target as never, { content: "scan", files });
	const follow = calls.find((c) => c[0] === "followUp")?.[1] as {
		files?: unknown;
		flags?: unknown;
	};
	assert.equal(follow.files, files);
	assert.equal(follow.flags, MessageFlags.Ephemeral);
});

test("a placeholder that cannot be deleted does not fail the reply", async () => {
	const { calls, target } = fakeTarget({ deleteFails: true });
	await replyPrivately(target as never, { content: "x" });
	assert.deepEqual(
		calls.map((c) => c[0]),
		["editReply", "followUp", "deleteReply"],
	);
});

test("a follow-up that fails leaves the error to the caller and does not delete", async () => {
	const { calls, target } = fakeTarget({ followUpFails: true });
	await assert.rejects(
		replyPrivately(target as never, { content: "x" }),
		/follow-up failed/,
	);
	assert.deepEqual(
		calls.map((c) => c[0]),
		["editReply", "followUp"],
	);
});

test("only a private reply after a public acknowledgement takes this path", () => {
	assert.equal(wantsPrivate(true, { flags: MessageFlags.Ephemeral }), true);
	assert.equal(wantsPrivate(false, { flags: MessageFlags.Ephemeral }), false);
	assert.equal(wantsPrivate(true, {}), false);
	assert.equal(wantsPrivate(true, { content: "x" }), false);
});
