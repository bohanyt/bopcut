// Why a draft whose assets failed to load did not apply. Every asset of a draft loads before the timeline
// changes, so one missing file holds back the whole draft: the ops that failed come first in the error,
// by number and name, and every other op says which op held it back.

import type { UndecodableVideoDetails } from "@/media/video-probe";

type Labelled = { op?: unknown; name?: unknown; agentId?: unknown };
/** A video of an op that the browser could not decode: its path, and what processing found (see media/video-probe). */
export type UndecodableVideo = { path: string } & UndecodableVideoDetails;

/** How an op is named in a message: its number in the draft (from 1), kind and name or agent id. */
function opName(op: Labelled, index: number): string {
	const label = typeof op.name === "string" && op.name ? ` "${op.name}"` : typeof op.agentId === "string" && op.agentId ? ` ${op.agentId}` : "";
	return `op ${index + 1} (${String(op.op ?? "?")}${label})`;
}

/** At most this many failed ops are named in the error; the results have every one. */
const NAMED = 3;

/**
 * The error and per-op results of a draft whose assets failed: `failures[i]` is op i's failure, if it
 * failed. `labels[i]` names op i (its kind, and its name or agent id). `undecodable[i]` lists op i's videos
 * the browser could not decode, given in its result as `undecodable` so an agent need not read the reason.
 */
export function assetFailureReport(labels: readonly Labelled[], failures: readonly (string | null | undefined)[],
	undecodable: readonly (readonly UndecodableVideo[] | undefined)[] = []) {
	const failed = labels.flatMap((op, index) => (failures[index] ? [{ index, name: opName(op, index), reason: failures[index]! }] : []));
	const first = failed[0];
	const named = failed.slice(0, NAMED).map(({ name, reason }) => `${name}: ${reason}`).join("; ");
	const more = failed.length > NAMED ? `; and ${failed.length - NAMED} more` : "";
	const error = `${failed.length === 1 ? "the assets of 1 op" : `the assets of ${failed.length} ops`} failed to load, so nothing was applied ` +
		`(a draft applies only when all its assets load): ${named}${more}. Fix ${failed.length === 1 ? "that op" : "those ops"} or leave ${failed.length === 1 ? "it" : "them"} out, and resend.`;
	const results = labels.map((op, index) => ({
		...op, ok: false,
		...(failures[index]
			? { error: failures[index], ...(undecodable[index]?.length && { undecodable: undecodable[index] }) }
			: { skipped: true, error: first ? `not applied: ${first.name} failed to load its assets (${first.reason})` : "not applied" }),
	}));
	return { error, results, failed: failed.length };
}
