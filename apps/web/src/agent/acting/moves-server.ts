// The moves of one's own that were given once are there from then on, in every project: they are kept in the agent
// workspace. And a move taken from a character on a saved timeline.
import { promises as fs } from "node:fs";
import path from "node:path";
import { atomicWrite } from "@/services/storage/server/files";
import { TICKS_PER_SECOND } from "@/wasm";
import { readReviewableProject } from "../transcript-view-server";
import { contentOf } from "./kept";
import { type Move, moveOf, type MoveFrom, readMoves } from "./moves";
import { ACTIONS } from "./script";

const fileOf = (workspace: string) => path.join(workspace, "moves.json");

/** The moves given before, by name. One that is broken is left out. */
export async function keptMoves(workspace: string, taken: readonly string[]): Promise<Record<string, Move>> {
	const stored: unknown = await fs.readFile(fileOf(workspace), "utf8").then(JSON.parse).catch(() => null);
	if (!stored || typeof stored !== "object") return {};
	return Object.assign({}, ...Object.entries(stored as Record<string, Move>).map(([name, move]) => readMoves([{ ...move, name }], taken).moves)) as Record<string, Move>;
}
export async function keepMoves(workspace: string, moves: Record<string, Move>): Promise<void> {
	await atomicWrite(fileOf(workspace), `${JSON.stringify(moves, null, "\t")}\n`);
}

/** The moves an animation may ask for: those given with it (`input`), and those kept from before. `keep` writes the new ones down and says so. */
export async function movesFor(input: unknown, { workspace, projectId, signal }: { workspace: string; projectId?: string; signal: AbortSignal }): Promise<{ moves: Record<string, Move>; problems: string[]; keep: () => Promise<string[]> }> {
	const own = readMoves(input, ACTIONS), known = await keptMoves(workspace, ACTIONS), moves: Record<string, Move> = { ...known, ...own.moves }, problems = [...own.problems];
	for (const [move, { projectId: of = projectId, stays, repeat, ...from }] of Object.entries(own.wanted)) {
		try {
			if (!of) throw new Error("give it the projectId it is in");
			moves[move] = { keys: await moveFrom(from, of, signal), ...((stays ?? from.to === undefined) && { stays: true }), ...(repeat && { repeat }) };
		} catch (error) { signal.throwIfAborted(); problems.push(`moves ${move}.from: ${(error as Error).message}`); }
	}
	return { moves, problems, keep: async () => {
		const fresh = Object.keys(moves).filter((move) => JSON.stringify(moves[move]) !== JSON.stringify(known[move]));
		if (!fresh.length) return [];
		await keepMoves(workspace, moves);
		return [`${fresh.join(", ")} ${fresh.length === 1 ? "is" : "are"} kept: from now on ask for ${fresh.length === 1 ? "it" : "them"} by name with do, in any project, without moves.`];
	} };
}

/** The pose or the movement of the character `who` on a timeline. */
export async function moveFrom({ who, at, to }: MoveFrom, projectId: string, signal: AbortSignal): Promise<Move["keys"]> {
	const { root, scenes } = await readReviewableProject(projectId, signal);
	if (!root) throw new Error("that project has no timeline");
	const seen = new Set<string>();
	const outer = contentOf(root.tracks).clips, inside = outer.flatMap((clip) => {
		const scene = scenes.find(({ id }) => id === clip.sceneId), start = clip.startTime / TICKS_PER_SECOND, zero = start - clip.trimStart / TICKS_PER_SECOND;
		return scene?.space === "3d" && at >= start && at < start + clip.duration / TICKS_PER_SECOND ? [{ clips: contentOf(scene.tracks).clips, zero }] : [];
	});
	for (const { clips, zero } of [...inside, { clips: outer, zero: 0 }]) for (const clip of clips) {
		const start = clip.startTime / TICKS_PER_SECOND + zero, end = start + clip.duration / TICKS_PER_SECOND;
		if (!clip.mediaId || at < start || at >= end) continue;
		seen.add(clip.name);
		if (clip.name.toLowerCase() !== who.toLowerCase()) continue;
		const keys = moveOf(clip, at - zero, to === undefined ? undefined : Math.min(to, end) - zero);
		if (Object.keys(keys[0]).length < 2) throw new Error(`${clip.name} is not posed there: no arm, leg, head or body is turned`);
		return keys;
	}
	throw new Error(`no ${who} at ${at} s${seen.size ? `. There: ${[...seen].join(", ")}` : ""}`);
}
