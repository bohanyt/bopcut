// Makes something again under the same name: the version before goes, and what was changed on it by hand is done again
// on the new one. For make_animation and make_story.
import type { TimelineElement, TScene } from "@/timeline";
import type { AgentElement } from "../elements";
import { submitDraft } from "../mcp-drafts";
import { readReviewableProject } from "../transcript-view-server";
import { type Clip, type Made, madeBefore, pieceOf, readMade, redoEdits, rememberMade } from "./kept";
import type { Args, Context } from "./make";

type Sends = Pick<Context, "drafts" | "signal" | "stage">;

/** A list that stays short. */
export const few = (list: readonly string[]) => [...list.slice(0, 12), ...(list.length > 12 ? [`${list.length - 12} more`] : [])].join("; ");

export async function sent(ops: Args[], label: string, projectId: string, sceneId: string, context: Pick<Sends, "drafts">) {
	const { value } = await submitDraft({ ops, label, sceneId }, projectId, context.drafts);
	if (value.answered !== true) throw new Error(`${String(value.message)} (get_draft_result with projectId ${projectId} and rev ${String(value.rev)})`);
	const result = value.result as { error?: unknown; staged?: unknown; warnings?: unknown; results?: { ok?: boolean; error?: unknown }[] };
	const failed = (result.results ?? []).flatMap((each, i) => (each.ok === false ? [`${String(ops[i]?.op)} ${String((ops[i]?.element as AgentElement | undefined)?.agent_id ?? "")}: ${String(each.error)}`] : []));
	if (value.applied !== true) throw new Error(`${String(value.message)}${failed.length ? ` ${failed.join("; ")}` : ""} The project is ${projectId}.`);
	return { failed, staged: result.staged === true };
}

export type Earlier = { projectId: string; id: string; mine: RegExp; root: TScene; scenes: readonly TScene[]; made: Made | null; theirs: Made; /** Its clips by their agent ids. */ old: string[]; /** Pieces it was cut in since. */ pieces: string[]; clips: readonly TimelineElement[]; /** The ops that take it away. */ gone: Args[]; /** Main has nothing else on it: it starts at 0 and has no gaps, so only the first thing goes there. */ mainIsFree: boolean };

/** What is on the timeline of what was made under this name before. `mine`: its agent ids. */
export async function earlierVersion({ projectId, id, mine, root, scenes }: Pick<Earlier, "projectId" | "id" | "mine" | "root" | "scenes">): Promise<Earlier> {
	const made = await madeBefore(projectId, id), clips = [root.tracks.main, ...root.tracks.overlay, ...root.tracks.audio].flatMap((track): readonly TimelineElement[] => track.elements);
	const old = [...new Set(clips.flatMap(({ agentId }) => (agentId && mine.test(agentId) ? [agentId] : [])))];
	const theirs = readMade({ root, scenes, mine: () => true }), pieces = made ? theirs.clips.filter((clip) => pieceOf(made, clip)).map((clip) => clip.id) : [];
	return {
		projectId, id, mine, root, scenes, made, theirs, old, pieces, clips,
		gone: [...old.map((agentId) => ({ op: "delete", match: { agentId } })), ...pieces.map((piece) => ({ op: "delete", match: { id: piece } }))],
		mainIsFree: root.tracks.main.elements.every(({ id: own, agentId }) => (!!agentId && mine.test(agentId)) || pieces.includes(own)),
	};
}

/** Remembers how this version was made, and does again on it what was changed on the one before: what it kept. `said`: the words of a scene, by the agent id of its clip. */
export async function keepEdits({ projectId, id, mine, root, scenes, made, theirs, old, pieces, clips }: Earlier, { name, said = {}, keep, notes, context }: { name: string; said?: Record<string, string>; keep: boolean; notes: string[]; context: Sends }): Promise<string[]> {
	const { signal, stage } = context;
	const placed = await readReviewableProject(projectId, signal, { includeStaged: false }), next = readMade({ root: placed.root!, scenes: placed.scenes, mine: ({ agentId }: Clip) => !!agentId && mine.test(agentId), said });
	await rememberMade(projectId, id, next.clips.length ? next : null);
	if (!old.length) return [];
	if (!made || !made.clips.some((clip) => theirs.clips.some((each) => each.id === clip.id))) {
		// Made before this was remembered: only that something was changed is known.
		const marked = [root, ...scenes.filter((scene) => clips.some((clip) => clip.type === "compound" && clip.sceneId === scene.id && !!clip.agentId && mine.test(clip.agentId)))]
			.flatMap(({ id: of, tracks }) => [tracks.main, ...tracks.overlay, ...tracks.audio].flatMap((track): readonly TimelineElement[] => track.elements).filter((clip) => clip.humanFields?.length && (of !== root.id || (!!clip.agentId && mine.test(clip.agentId)))).map((clip) => clip.name));
		if (marked.length) notes.push(`The earlier version had changes by hand on ${[...new Set(marked)].slice(0, 8).join(", ")}, which are gone: how it was made is not known. Tell the person; Undo brings it back.`);
		return [];
	}
	const { ops: again, kept, lost } = redoEdits({ made, now: theirs, next });
	if (pieces.length) lost.push("scenes or voice that had been cut in pieces");
	if (!keep) { if (kept.length + lost.length) notes.push(`Gone, as keepEdits is false: ${few([...kept, ...lost])}.`); return []; }
	if (again.length) {
		stage("doing again what was changed by hand");
		try {
			lost.push(...(await sent(again, `Changes kept in ${name}`, projectId, root.id, context)).failed);
		} catch (error) {
			signal.throwIfAborted();
			lost.push(...kept.splice(0), (error as Error).message);
		}
	}
	if (lost.length) notes.push(`Changed on the earlier version and not kept: ${few(lost)}. Do these again with submit_draft where they still make sense, or tell the person.`);
	return kept;
}
