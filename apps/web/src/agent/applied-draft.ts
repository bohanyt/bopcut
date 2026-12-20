// The last agent draft applied, for the card above the timeline (Play changes, What changed, Undo). It
// holds the timeline before and after the draft and the draft's own Undo step; the list and the places
// are worked out from them when asked, against the timeline as it is then.
import { create } from "zustand";
import type { Command } from "@/commands/base-command";
import type { TimelineElement, TScene } from "@/timeline";
import type { DraftCut } from "./draft-cuts";
import { diffEdits, type EditItem, type EditLine } from "./edit-log";
import { orderedTracks } from "./scene-graph";
import { buildAllEditItems, buildEditItems } from "./snapshot";

export type AppliedDraft = {
	/** Tells one draft's card from the next one's. */
	id: number;
	/** When it was applied (ms since the epoch). */
	at: number;
	projectId: string;
	/** The draft's label, when the agent gave one. */
	label: string | null;
	/** Ops the draft applied, and ops that failed. */
	applied: number;
	failed: number;
	/** The Mix the draft changed, named when none of its changes is in view. */
	rootSceneId: string;
	elsewhere: string | null;
	before: TScene[];
	after: TScene[];
	/** What it cut out of that Mix, so that Reject can open one of the cuts again. */
	cuts: DraftCut[];
	/** Whether clips moved up behind what it made shorter. */
	ripple: boolean;
	mediaName: Map<string, string>;
	/** The draft's step in Undo. */
	command: Command;
};

let nextId = 1;

/** Drafts kept for the AI indicator's list: each holds the timeline before and after it. */
export const SESSION_DRAFTS = 10;

/**
 * The card's draft: the latest one applied in this tab, until it is dismissed. `session` keeps the drafts
 * applied in this tab to the open project, newest first (at most SESSION_DRAFTS), for the AI indicator
 * (#1731); a draft to another project starts it again.
 */
export const useAppliedDraft = create<{ draft: AppliedDraft | null; session: AppliedDraft[] }>(() => ({ draft: null, session: [] }));

export function showAppliedDraft(draft: Omit<AppliedDraft, "id" | "at">): void {
	const shown = { ...draft, id: nextId++, at: Date.now() };
	const earlier = useAppliedDraft.getState().session.filter(({ projectId }) => projectId === draft.projectId);
	useAppliedDraft.setState({ draft: shown, session: [shown, ...earlier].slice(0, SESSION_DRAFTS) });
}

/** Another project is open: the drafts kept for one before it go (each holds two timelines). */
export function keepSessionOf(projectId: string | null): void {
	const { session } = useAppliedDraft.getState();
	if (session.some((draft) => draft.projectId !== projectId)) {
		useAppliedDraft.setState({ session: session.filter((draft) => draft.projectId === projectId) });
	}
}

export function dismissAppliedDraft(id?: number): void {
	const { draft } = useAppliedDraft.getState();
	if (draft && (id === undefined || draft.id === id)) useAppliedDraft.setState({ draft: null });
}

/** One field the draft changed on a clip. */
export type ChangeRow = { field: string; from: unknown; to: unknown };

/** A clip the draft added, deleted or changed, with what changed on it. */
export type ChangedClip = {
	key: string;
	elementId: string;
	sceneId: string;
	name: string;
	track: string;
	kind: EditLine["kind"];
	rows: ChangeRow[];
	/** The clip as it is after the change, or as it was when it was deleted: its kind says what its settings are called. */
	element?: TimelineElement;
};

const keyOf = (item: { sceneId: string; elementId?: string; id?: string }) => `${item.sceneId}\u0000${item.elementId ?? item.id}`;

/** What the draft changed, clip by clip, in timeline order. */
export function changedClips({ before, after, mediaName }: Pick<AppliedDraft, "before" | "after" | "mediaName">): ChangedClip[] {
	const project = "draft";
	const lines = diffEdits(
		{ projectId: project, items: buildAllEditItems({ scenes: before, mediaName }) },
		{ projectId: project, items: buildAllEditItems({ scenes: after, mediaName }) },
		"", { structural: true },
	);
	const clips = new Map<string, ChangedClip>();
	const elementsIn = (scenes: TScene[]) => scenes.flatMap(({ tracks }) => orderedTracks(tracks)).flatMap((track): TimelineElement[] => track.elements);
	/** The clips a clip is attached to, by name. */
	const namesIn = (scenes: TScene[], ids: unknown) => (Array.isArray(ids)
		? [...new Set(elementsIn(scenes).flatMap(({ id, name }) => (ids.includes(id) ? [name] : [])))].join(", ")
		: ids);
	const elements = new Map([...before, ...after].flatMap((scene) => elementsIn([scene]).map((element) => [keyOf({ sceneId: scene.id, id: element.id }), element] as const)));
	for (const line of lines) {
		const key = keyOf(line);
		let clip = clips.get(key);
		if (!clip) {
			clip = { key, elementId: line.elementId, sceneId: line.sceneId, name: line.name, track: line.track, kind: line.kind, rows: [], element: elements.get(key) };
			clips.set(key, clip);
		}
		// An added or deleted clip is one row: the whole of it.
		if (line.kind !== "set") clip.kind = line.kind;
		const { field, from, to } = line;
		clip.rows.push(field === "attachedTo" ? { field, from: namesIn(before, from), to: namesIn(after, to) } : { field, from, to });
	}
	return [...clips.values()];
}

/** Where a changed clip is on a timeline, in its seconds. */
export type Place = { start: number; end: number };

/**
 * Where each changed clip is on the timeline of `sceneId` (the one open): where it is now, or for a clip
 * the draft deleted, where it was. A clip not on that timeline (another Mix) has none.
 */
export function placesOn({ sceneId, scenes, before, mediaName, clips }: {
	sceneId: string;
	scenes: TScene[];
	before: TScene[];
	mediaName: Map<string, string>;
	clips: readonly ChangedClip[];
}): Map<string, Place> {
	const where = (items: EditItem[]) => new Map(items.map((item) => [keyOf(item), item]));
	const now = where(buildEditItems({ scenes, rootSceneId: sceneId, mediaName }));
	const then = before.some(({ id }) => id === sceneId) ? where(buildEditItems({ scenes: before, rootSceneId: sceneId, mediaName })) : new Map<string, EditItem>();
	const places = new Map<string, Place>();
	for (const clip of clips) {
		const item = clip.kind === "delete" ? then.get(clip.key) : now.get(clip.key);
		if (item?.rootStart === undefined || item.rootEnd === undefined) continue;
		places.set(clip.key, { start: item.rootStart, end: Math.max(item.rootStart, item.rootEnd) });
	}
	return places;
}
