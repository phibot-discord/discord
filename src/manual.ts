import { kvKey } from "../plugins/phi/lib/const.ts";
import type { PhiRuntime } from "../plugins/phi/lib/runtime.ts";
import { updateSave } from "../plugins/phi/lib/saves.ts";
import { logger } from "./logger.ts";
import type { Kv } from "./sdk/index.ts";

const MANUAL = (userId: string) => kvKey("manualSave", userId);
const HISB30 = (userId: string) => kvKey("hisb30", userId);

function snapsSince(raw: string | undefined, since: number): unknown[] {
	try {
		const rows: unknown = JSON.parse(raw || "[]");
		if (!Array.isArray(rows)) return [];
		return rows.filter((row) => Number(row?.t) >= since);
	} catch {
		return [];
	}
}

async function clearManual(
	db: Kv,
	userId: string,
	bindStarted: number,
): Promise<boolean> {
	const had = Boolean(await db.get(MANUAL(userId)));
	if (!had) return false;
	await db.del(MANUAL(userId));
	const kept = snapsSince(await db.get(HISB30(userId)), bindStarted);
	if (kept.length) await db.set(HISB30(userId), JSON.stringify(kept));
	else await db.del(HISB30(userId));
	return true;
}

async function leaveManualMode(db: Kv, userId: string, bindStarted: number) {
	try {
		await clearManual(db, userId, bindStarted);
	} catch (err) {
		logger.warn(
			`manual cleanup skipped: ${err instanceof Error ? err.message : err}`,
		);
	}
}

export async function bindAndLeaveManual(
	rt: PhiRuntime,
	db: Kv,
	userId: string,
	token: string,
	global: boolean,
) {
	const bindStarted = Date.now();
	const save = await updateSave(rt, db, userId, { token, global });
	await leaveManualMode(db, userId, bindStarted);
	return save;
}
