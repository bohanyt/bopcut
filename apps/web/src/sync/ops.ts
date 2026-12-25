// Small, serializable timeline changes: what every edit of the scenes is made of. A change carries the
// value it replaces (`from`), so whoever applies it can tell a conflict (someone changed that value
// meanwhile) from a change that merges. `diffScenes(before, after)` turns any edit into ops (tracks come and
// go empty, their clips one by one, so another writer's change to one of them still merges);
// `applyOps(before, ops)` gives `after` back exactly. Edits, sync between tabs, the edit log and agent
// tools can then share one vocabulary.
import type { Bookmark, TScene, TimelineElement, TimelineTrack } from "@/timeline/types";

export type TrackGroup = "overlay" | "main" | "audio";

// `index` on an add puts the item at that position (else at the end); on a remove it says where the
// item was, so the inverse puts it back there.
export type SceneOp =
	| { op: "scene.add"; scene: TScene; index?: number }
	| { op: "scene.remove"; sceneId: string; scene: TScene; index?: number }
	| { op: "scene.set"; sceneId: string; field: string; from: unknown; to: unknown }
	| { op: "scenes.order"; from: string[]; to: string[] };

export type TrackOp =
	| { op: "track.add"; sceneId: string; group: TrackGroup; track: TimelineTrack; index?: number }
	| { op: "track.remove"; sceneId: string; group: TrackGroup; trackId: string; track: TimelineTrack; index?: number }
	| { op: "track.set"; sceneId: string; trackId: string; field: string; from: unknown; to: unknown }
	| { op: "tracks.order"; sceneId: string; group: TrackGroup; from: string[]; to: string[] };

export type ElementOp =
	| { op: "element.add"; sceneId: string; trackId: string; element: TimelineElement; index?: number }
	| { op: "element.remove"; sceneId: string; trackId: string; elementId: string; element: TimelineElement; index?: number }
	/** `field` is a key of the element, or `params.<key>` for one of its params. */
	| { op: "element.set"; sceneId: string; trackId: string; elementId: string; field: string; from: unknown; to: unknown }
	/** `fromIndex`: where it was in its old track; `index`: where it goes in the new one (else the end). */
	| { op: "element.move"; sceneId: string; elementId: string; fromTrackId: string; toTrackId: string; fromIndex?: number; index?: number }
	| { op: "elements.order"; sceneId: string; trackId: string; from: string[]; to: string[] };

export type TimelineOp = SceneOp | TrackOp | ElementOp;

/** An op that could not apply as written: the value it replaces changed, or what it names is gone. */
export type OpConflict = { op: TimelineOp; reason: string };

// ---------------------------------------------------------------------------------------------
// Equality of stored values: JSON-like data, Dates by time, anything else (an AudioBuffer) by identity.

function isPlainObject(value: unknown): value is Record<string, unknown> {
	if (value === null || typeof value !== "object") return false;
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

export function sameValue(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
	if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, i) => sameValue(item, b[i]));
	if (isPlainObject(a) && isPlainObject(b)) {
		const keys = Object.keys(a).filter((key) => a[key] !== undefined);
		const otherKeys = Object.keys(b).filter((key) => b[key] !== undefined);
		return keys.length === otherKeys.length && keys.every((key) => sameValue(a[key], b[key]));
	}
	return typeof a === "number" && typeof b === "number" && Number.isNaN(a) && Number.isNaN(b);
}

// ---------------------------------------------------------------------------------------------
// Diff

const groupTracks = (scene: TScene, group: TrackGroup): TimelineTrack[] =>
	group === "main" ? [scene.tracks.main] : scene.tracks[group];
const GROUPS: TrackGroup[] = ["overlay", "main", "audio"];

function allTracks(scene: TScene): { group: TrackGroup; track: TimelineTrack }[] {
	return GROUPS.flatMap((group) => groupTracks(scene, group).map((track) => ({ group, track })));
}

const keysOf = (...objects: object[]) => [...new Set(objects.flatMap((object) => Object.keys(object)))];

function elementSets(sceneId: string, trackId: string, before: TimelineElement, after: TimelineElement): ElementOp[] {
	if (before === after) return [];
	const ops: ElementOp[] = [];
	const from = before as unknown as Record<string, unknown>;
	const to = after as unknown as Record<string, unknown>;
	for (const key of keysOf(from, to)) {
		if (key === "id") continue;
		if (key === "params" && isPlainObject(from.params) && isPlainObject(to.params)) {
			const fromParams = from.params;
			const toParams = to.params;
			if (fromParams === toParams) continue;
			for (const param of keysOf(fromParams, toParams)) {
				if (!sameValue(fromParams[param], toParams[param])) {
					ops.push({ op: "element.set", sceneId, trackId, elementId: after.id, field: `params.${param}`, from: fromParams[param], to: toParams[param] });
				}
			}
			continue;
		}
		if (!sameValue(from[key], to[key])) ops.push({ op: "element.set", sceneId, trackId, elementId: after.id, field: key, from: from[key], to: to[key] });
	}
	return ops;
}

function trackSets(sceneId: string, before: TimelineTrack, after: TimelineTrack): TrackOp[] {
	const from = before as unknown as Record<string, unknown>;
	const to = after as unknown as Record<string, unknown>;
	return keysOf(from, to)
		.filter((key) => key !== "id" && key !== "elements" && !sameValue(from[key], to[key]))
		.map((key) => ({ op: "track.set", sceneId, trackId: after.id, field: key, from: from[key], to: to[key] }));
}

function sameOrder(a: string[], b: string[]) {
	return a.length === b.length && a.every((id, i) => id === b[i]);
}

function sceneSets(before: TScene, after: TScene, skip: string[]): SceneOp[] {
	const from = before as unknown as Record<string, unknown>;
	const to = after as unknown as Record<string, unknown>;
	return keysOf(from, to)
		.filter((key) => key !== "id" && !skip.includes(key) && !sameValue(from[key], to[key]))
		.map((key) => ({ op: "scene.set", sceneId: after.id, field: key, from: from[key], to: to[key] }));
}

/** Ops for one scene that exists before and after. */
function diffScene(before: TScene, after: TScene): TimelineOp[] {
	const sceneId = after.id;
	if (before === after) return [];
	const beforeTracks = new Map(allTracks(before).map((entry) => [entry.track.id, entry]));
	const afterTracks = new Map(allTracks(after).map((entry) => [entry.track.id, entry]));
	// A track that changes group, or a replaced main track, is rare: the scene's tracks are set whole.
	const regrouped = [...afterTracks.values()].some(({ group, track }) => beforeTracks.has(track.id) && beforeTracks.get(track.id)!.group !== group);
	if (regrouped || before.tracks.main.id !== after.tracks.main.id) return sceneSets(before, after, []);

	const ops: TimelineOp[] = [];
	const kept = (id: string) => beforeTracks.has(id) && afterTracks.has(id);
	// Where each element is after.
	const homes = new Map<string, string>();
	for (const { track } of afterTracks.values()) for (const element of track.elements) homes.set(element.id, track.id);
	const beforeElement = new Map<string, { trackId: string; element: TimelineElement }>();
	for (const { track } of beforeTracks.values()) for (const element of track.elements) beforeElement.set(element.id, { trackId: track.id, element });
	// The element order of every track as the ops leave it, followed in the order the ops are emitted
	// (positions recorded on removes and moves let the inverse put items back where they were).
	const order = new Map<string, string[]>();
	for (const { track } of afterTracks.values()) order.set(track.id, []);
	for (const { track } of beforeTracks.values()) order.set(track.id, track.elements.map((element) => element.id));
	const takeOut = (trackId: string, id: string) => {
		const ids = order.get(trackId)!;
		const index = ids.indexOf(id);
		ids.splice(index, 1);
		return index;
	};

	// 1. New tracks, still empty.
	for (const { group, track } of afterTracks.values()) if (!kept(track.id)) ops.push({ op: "track.add", sceneId, group, track: withElements(track, []) });

	// 2. Elements that leave a track: moved to another one, or gone.
	for (const { track } of beforeTracks.values()) {
		for (const element of track.elements) {
			const home = homes.get(element.id);
			if (home === track.id) continue;
			if (home !== undefined) {
				const fromIndex = takeOut(track.id, element.id);
				ops.push({ op: "element.move", sceneId, elementId: element.id, fromTrackId: track.id, toTrackId: home, fromIndex });
				order.get(home)!.push(element.id);
			} else {
				const index = takeOut(track.id, element.id);
				ops.push({ op: "element.remove", sceneId, trackId: track.id, elementId: element.id, element, index });
			}
		}
	}

	// 3. Elements: changed fields, new ones, and the order.
	for (const { track } of afterTracks.values()) {
		const ids = order.get(track.id)!;
		for (const element of track.elements) {
			const was = beforeElement.get(element.id);
			if (was) {
				ops.push(...elementSets(sceneId, track.id, was.element, element));
				continue;
			}
			ops.push({ op: "element.add", sceneId, trackId: track.id, element });
			ids.push(element.id);
		}
		const wanted = track.elements.map((element) => element.id);
		if (!sameOrder(ids, wanted)) ops.push({ op: "elements.order", sceneId, trackId: track.id, from: [...ids], to: wanted });
	}

	// 4. Tracks that go away, empty by now, and where they were in their group.
	const groupOrder = {
		overlay: [...before.tracks.overlay.map((track) => track.id), ...after.tracks.overlay.map((track) => track.id).filter((id) => !kept(id))],
		audio: [...before.tracks.audio.map((track) => track.id), ...after.tracks.audio.map((track) => track.id).filter((id) => !kept(id))],
		main: [before.tracks.main.id],
	};
	for (const { group, track } of beforeTracks.values()) {
		if (kept(track.id)) continue;
		const ids = groupOrder[group];
		const index = ids.indexOf(track.id);
		ids.splice(index, 1);
		ops.push({ op: "track.remove", sceneId, group, trackId: track.id, track: withElements(track, []), index });
	}

	// 5. Track settings and order.
	for (const { track } of afterTracks.values()) if (kept(track.id)) ops.push(...trackSets(sceneId, beforeTracks.get(track.id)!.track, track));
	for (const group of ["overlay", "audio"] as const) {
		const ids = [...before.tracks[group].map((track) => track.id).filter(kept), ...after.tracks[group].map((track) => track.id).filter((id) => !kept(id))];
		const wanted = after.tracks[group].map((track) => track.id);
		if (!sameOrder(ids, wanted)) ops.push({ op: "tracks.order", sceneId, group, from: ids, to: wanted });
	}

	// 6. Scene fields (name, bookmarks, ...).
	ops.push(...sceneSets(before, after, ["tracks"]));
	return ops;
}

/** The ops that turn `before` into `after`. */
export function diffScenes(before: TScene[], after: TScene[]): TimelineOp[] {
	if (before === after) return [];
	const ops: TimelineOp[] = [];
	const old = new Map(before.map((scene) => [scene.id, scene]));
	const next = new Map(after.map((scene) => [scene.id, scene]));
	for (const scene of after) if (!old.has(scene.id)) ops.push({ op: "scene.add", scene });
	for (const scene of after) {
		const prev = old.get(scene.id);
		if (prev) ops.push(...diffScene(prev, scene));
	}
	const current = [...before.map((scene) => scene.id), ...after.filter((scene) => !old.has(scene.id)).map((scene) => scene.id)];
	for (const scene of before) {
		if (next.has(scene.id)) continue;
		const index = current.indexOf(scene.id);
		current.splice(index, 1);
		ops.push({ op: "scene.remove", sceneId: scene.id, scene, index });
	}
	const ids = current;
	const wanted = after.map((scene) => scene.id);
	if (!sameOrder(ids, wanted)) ops.push({ op: "scenes.order", from: ids, to: wanted });
	return ops;
}

// ---------------------------------------------------------------------------------------------
// Apply

/** A copy of `items` with `item` at `index` (the end when there is no index, or it is past the end). */
function insertAt<T>(items: readonly T[], item: T, index?: number): T[] {
	if (index === undefined || index >= items.length) return [...items, item];
	const next = [...items];
	next.splice(Math.max(0, index), 0, item);
	return next;
}

/** Puts `items` in the order of `wanted`; one it does not know (another writer's) stays before the item it was before, or at the end. */
function reorder<T extends { id: string }>(items: T[], wanted: string[]): T[] {
	const known = new Set(wanted), byId = new Map(items.map((item) => [item.id, item]));
	const before = new Map<string, T[]>();
	let waiting: T[] = [];
	for (const item of items) {
		if (!known.has(item.id)) waiting.push(item);
		else if (waiting.length) {
			before.set(item.id, waiting);
			waiting = [];
		}
	}
	return [...wanted.flatMap((id) => { const item = byId.get(id); return item ? [...(before.get(id) ?? []), item] : []; }), ...waiting];
}

function setGroup(scene: TScene, group: TrackGroup, tracks: TimelineTrack[]): TScene {
	if (group === "main") return { ...scene, tracks: { ...scene.tracks, main: tracks[0] as TScene["tracks"]["main"] } };
	return { ...scene, tracks: { ...scene.tracks, [group]: tracks } } as TScene;
}

function findTrack(scene: TScene, trackId: string): { group: TrackGroup; index: number; track: TimelineTrack } | null {
	for (const group of GROUPS) {
		const tracks = groupTracks(scene, group);
		const index = tracks.findIndex((track) => track.id === trackId);
		if (index >= 0) return { group, index, track: tracks[index] };
	}
	return null;
}

function replaceTrack(scene: TScene, trackId: string, change: (track: TimelineTrack) => TimelineTrack): TScene {
	const found = findTrack(scene, trackId)!;
	const tracks = [...groupTracks(scene, found.group)];
	tracks[found.index] = change(found.track);
	return setGroup(scene, found.group, tracks);
}

function withElements(track: TimelineTrack, elements: TimelineElement[]): TimelineTrack {
	return { ...track, elements } as TimelineTrack;
}

function setField(target: Record<string, unknown>, field: string, value: unknown): Record<string, unknown> {
	const next = { ...target };
	if (value === undefined) delete next[field];
	else next[field] = value;
	return next;
}

/** A note's key across writers: its id, or its time for an old note without one. */
const noteKey = (note: Bookmark) => (typeof note.id === "string" && note.id ? note.id : `@${note.time}`);
const hasId = (note: Bookmark) => typeof note.id === "string" && !!note.id;

function keyedNotes(list: unknown): Map<string, Bookmark> | null {
	if (list === undefined || list === null) return new Map();
	if (!Array.isArray(list)) return null;
	const keyed = new Map<string, Bookmark>();
	for (const note of list as Bookmark[]) {
		if (!note || typeof note !== "object") return null;
		const key = noteKey(note);
		if (keyed.has(key)) return null;
		keyed.set(key, note);
	}
	return keyed;
}

/** The notes without an id, which are told apart only by their time (moving one changes its key). */
const idless = (notes: Map<string, Bookmark>) => [...notes.values()].filter((note) => !hasId(note));

/**
 * Whether notes without an id cannot be matched up by key. Moved, such a note gets a new key (its time),
 * so a side with a key the base lacks may have moved one: refused when the other side changed, moved or
 * removed a note at a key that side left (it would show twice, or come back). Changes in place and
 * removals on both sides, and each side moving another note, match up by key.
 */
function idlessClash(before: Map<string, Bookmark>, ours: Map<string, Bookmark>, others: Map<string, Bookmark>): boolean {
	if (sameValue(idless(ours), idless(others))) return false;
	const moves = (moving: Map<string, Bookmark>, staying: Map<string, Bookmark>) =>
		[...moving].some(([key, note]) => !hasId(note) && !before.has(key))
		&& [...before].some(([key, note]) => !hasId(note) && !moving.has(key) && !sameValue(note, staying.get(key)));
	return moves(ours, others) || moves(others, ours);
}

/**
 * A note's answer to a review is one choice: Keep sets `review` and `resolved`, Reject sets `review` alone.
 * Merged field by field, a Keep against a Reject would store a rejected note marked resolved, which hides
 * the rejection from the agent (see timeline/bookmarks/review.ts), so the two fields go together.
 */
const ANSWER_FIELDS = ["review", "resolved"] as const;

/** The value both sides agree on, or the one side that changed it; null when both changed it differently. */
function oneSided(before: unknown, mine: unknown, theirs: unknown): { value: unknown } | null {
	if (sameValue(mine, theirs) || sameValue(before, mine)) return { value: theirs };
	if (sameValue(before, theirs)) return { value: mine };
	return null;
}

/**
 * One note both writers changed, field by field: a field only one of them changed takes that change, and
 * replies both added are all kept (Keep on one side, the agent's reply on the other). A field they changed
 * differently keeps `theirs` (`lost`), and the other fields still merge, so a Keep stays beside another
 * writer's new text. The review answer (ANSWER_FIELDS) merges as one field.
 */
function mergeNote(was: Bookmark, mine: Bookmark, theirs: Bookmark): { note: Bookmark; lost: boolean } {
	const [before, ours, others] = [was, mine, theirs] as unknown as Record<string, unknown>[];
	const merged: Record<string, unknown> = {};
	let lost = false;
	const answerOf = (note: Record<string, unknown>) => ANSWER_FIELDS.map((key) => note[key] ?? null);
	const answer = oneSided(answerOf(before), answerOf(ours), answerOf(others));
	if (!answer) lost = true;
	const answerValue = (answer?.value ?? answerOf(others)) as unknown[];
	ANSWER_FIELDS.forEach((key, index) => {
		if (answerValue[index] !== null && answerValue[index] !== undefined) merged[key] = answerValue[index];
	});
	for (const key of new Set([...Object.keys(before), ...Object.keys(ours), ...Object.keys(others)])) {
		if ((ANSWER_FIELDS as readonly string[]).includes(key)) continue;
		const b = before[key], m = ours[key], t = others[key];
		let value: unknown;
		const side = oneSided(b, m, t);
		if (side) value = side.value;
		else if (key === "replies" && (m === undefined || Array.isArray(m)) && (t === undefined || Array.isArray(t))) {
			const known = new Set([...((b as { id?: unknown }[] | undefined) ?? []), ...((t as { id?: unknown }[] | undefined) ?? [])].map((reply) => reply?.id));
			value = [...((t as unknown[] | undefined) ?? []), ...((m as { id?: unknown }[] | undefined) ?? []).filter((reply) => !known.has(reply?.id))];
		} else {
			value = t;
			lost = true;
		}
		if (value !== undefined) merged[key] = value;
	}
	return { note: merged as unknown as Bookmark, lost };
}

/**
 * Notes travel as a scene's whole `bookmarks` list, so two writers that change different notes at once
 * would refuse each other. This merges them note by note: from `base`, the changes of `mine` (added,
 * changed or removed notes) go onto `theirs`; a note both changed is merged field by field (mergeNote).
 * Where they changed one field differently (that field), or one removed a note the other changed (the
 * note), `theirs` stays and the note is counted in `lost`. Order: theirs, then notes only `mine` added. Null when the lists cannot be merged
 * safely: not lists, two notes with one key, notes without an id that cannot be matched up (idlessClash),
 * or two notes left on one frame.
 */
export function mergeNoteLists({ base, mine, theirs }: { base: unknown; mine: unknown; theirs: unknown }): { notes: Bookmark[]; lost: number } | null {
	const [before, ours, others] = [keyedNotes(base), keyedNotes(mine), keyedNotes(theirs)];
	if (!before || !ours || !others) return null;
	if (idlessClash(before, ours, others)) return null;
	const notes: Bookmark[] = [];
	let lost = 0;
	for (const key of new Set([...others.keys(), ...ours.keys()])) {
		const was = before.get(key), mineNow = ours.get(key), theirsNow = others.get(key);
		let kept = theirsNow;
		if (!sameValue(was, mineNow) && !sameValue(mineNow, theirsNow)) {
			if (sameValue(was, theirsNow)) kept = mineNow;
			else if (was && mineNow && theirsNow) {
				const merged = mergeNote(was, mineNow, theirsNow);
				kept = merged.note;
				if (merged.lost) lost++;
			} else lost++;
		}
		if (kept) notes.push(kept);
	}
	if (new Set(notes.map((note) => note.time)).size !== notes.length) return null;
	return { notes, lost };
}

/**
 * Applies ops in order. With `check` (the default), an op whose `from` no longer matches, or whose
 * scene, track or element is missing (or already there, for an add), is skipped and reported; so is taking
 * away a track with clips the op does not list, which someone put there meanwhile.
 * `notes` merges a scene's notes list that changed since the op note by note instead (mergeNoteLists):
 * "keep-current" when the op is the newer writer's (a save merged into the stored timeline), "take-op"
 * when the op was stored first (another writer's event reaching a tab; a list that cannot be merged then
 * shows the op's). `notesLost` counts the notes both changed where the stored version won, and the lists
 * that could not be merged.
 */
export function applyOps(scenes: TScene[], ops: TimelineOp[], { check = true, notes }: {
	check?: boolean;
	notes?: "keep-current" | "take-op";
} = {}): { scenes: TScene[]; conflicts: OpConflict[]; notesLost: number } {
	let result = scenes;
	let notesLost = 0;
	const conflicts: OpConflict[] = [];
	const conflict = (op: TimelineOp, reason: string) => conflicts.push({ op, reason });
	const sceneIndex = (id: string) => result.findIndex((scene) => scene.id === id);
	const updateScene = (id: string, change: (scene: TScene) => TScene) => {
		const index = sceneIndex(id);
		result = result.with(index, change(result[index]));
	};

	for (const op of ops) {
		if (op.op === "scene.add") {
			if (sceneIndex(op.scene.id) >= 0) { conflict(op, "scene exists"); continue; }
			result = insertAt(result, op.scene, op.index);
			continue;
		}
		if (op.op === "scenes.order") {
			result = reorder(result, op.to);
			continue;
		}
		const sceneId = op.sceneId;
		const index = sceneIndex(sceneId);
		if (index < 0) { conflict(op, "no such scene"); continue; }
		const scene = result[index];
		switch (op.op) {
			case "scene.remove":
				result = result.filter((entry) => entry.id !== sceneId);
				break;
			case "scene.set": {
				const current = (scene as unknown as Record<string, unknown>)[op.field];
				let to = op.to;
				if (check && !sameValue(current, op.from)) {
					const merged = notes && op.field === "bookmarks"
						? mergeNoteLists(notes === "keep-current" ? { base: op.from, mine: op.to, theirs: current } : { base: op.from, mine: current, theirs: op.to })
						: null;
					if (merged) {
						notesLost += merged.lost;
						to = merged.notes;
					} else if (notes === "take-op" && op.field === "bookmarks") {
						// Stored first and not mergeable: it shows, as the server has it, rather than being skipped
						// (this tab's next save would then remove what the other writer added).
						notesLost++;
					} else { conflict(op, `scene ${op.field} changed`); break; }
				}
				result = result.with(index, setField(scene as unknown as Record<string, unknown>, op.field, to) as unknown as TScene);
				break;
			}
			case "track.add": {
				if (findTrack(scene, op.track.id)) { conflict(op, "track exists"); break; }
				if (op.group === "main") { conflict(op, "the main track is not added"); break; }
				updateScene(sceneId, (entry) => setGroup(entry, op.group, insertAt(groupTracks(entry, op.group), op.track, op.index)));
				break;
			}
			case "track.remove": {
				const found = findTrack(scene, op.trackId);
				if (!found) { conflict(op, "no such track"); break; }
				if (found.group === "main") { conflict(op, "the main track is not removed"); break; }
				const listed = new Set((op.track?.elements ?? []).map(({ id }) => id));
				if (check && found.track.elements.some(({ id }) => !listed.has(id))) { conflict(op, "the track has other clips"); break; }
				updateScene(sceneId, (entry) => setGroup(entry, found.group, groupTracks(entry, found.group).filter((track) => track.id !== op.trackId)));
				break;
			}
			case "track.set": {
				const found = findTrack(scene, op.trackId);
				if (!found) { conflict(op, "no such track"); break; }
				const current = (found.track as unknown as Record<string, unknown>)[op.field];
				if (check && !sameValue(current, op.from)) { conflict(op, `track ${op.field} changed`); break; }
				updateScene(sceneId, (entry) => replaceTrack(entry, op.trackId, (track) => setField(track as unknown as Record<string, unknown>, op.field, op.to) as unknown as TimelineTrack));
				break;
			}
			case "tracks.order":
				if (op.group !== "main") updateScene(sceneId, (entry) => setGroup(entry, op.group, reorder(groupTracks(entry, op.group), op.to)));
				break;
			case "element.add": {
				const found = findTrack(scene, op.trackId);
				if (!found) { conflict(op, "no such track"); break; }
				if (found.track.elements.some((element) => element.id === op.element.id)) { conflict(op, "element exists"); break; }
				updateScene(sceneId, (entry) => replaceTrack(entry, op.trackId, (track) => withElements(track, insertAt<TimelineElement>(track.elements, op.element, op.index))));
				break;
			}
			case "element.remove": {
				const found = findTrack(scene, op.trackId);
				if (!found?.track.elements.some((element) => element.id === op.elementId)) { conflict(op, "no such element"); break; }
				updateScene(sceneId, (entry) => replaceTrack(entry, op.trackId, (track) => withElements(track, track.elements.filter((element) => element.id !== op.elementId))));
				break;
			}
			case "element.set": {
				const found = findTrack(scene, op.trackId);
				const element = found?.track.elements.find((entry) => entry.id === op.elementId);
				if (!element) { conflict(op, "no such element"); break; }
				const record = element as unknown as Record<string, unknown>;
				const isParam = op.field.startsWith("params.");
				const params = (record.params ?? {}) as Record<string, unknown>;
				const current = isParam ? params[op.field.slice(7)] : record[op.field];
				if (check && !sameValue(current, op.from)) { conflict(op, `element ${op.field} changed`); break; }
				const next = isParam
					? { ...record, params: setField(params, op.field.slice(7), op.to) }
					: setField(record, op.field, op.to);
				updateScene(sceneId, (entry) => replaceTrack(entry, op.trackId, (track) =>
					withElements(track, track.elements.map((item) => (item.id === op.elementId ? next as unknown as TimelineElement : item)))));
				break;
			}
			case "element.move": {
				const from = findTrack(scene, op.fromTrackId);
				const to = findTrack(scene, op.toTrackId);
				const element = from?.track.elements.find((entry) => entry.id === op.elementId);
				if (!element || !to) { conflict(op, !element ? "no such element" : "no such track"); break; }
				if (to.track.elements.some((entry) => entry.id === op.elementId)) { conflict(op, "element exists"); break; }
				updateScene(sceneId, (entry) => replaceTrack(
					replaceTrack(entry, op.fromTrackId, (track) => withElements(track, track.elements.filter((item) => item.id !== op.elementId))),
					op.toTrackId, (track) => withElements(track, insertAt<TimelineElement>(track.elements, element, op.index))));
				break;
			}
			case "elements.order": {
				const found = findTrack(scene, op.trackId);
				if (!found) { conflict(op, "no such track"); break; }
				updateScene(sceneId, (entry) => replaceTrack(entry, op.trackId, (track) => withElements(track, reorder<TimelineElement>(track.elements, op.to))));
				break;
			}
		}
	}
	return { scenes: result, conflicts, notesLost };
}

// ---------------------------------------------------------------------------------------------
// Sending ops: JSON, with Dates kept as Dates (scene times) and strings that look like dates left alone.
// A library sound's decoded audio (`buffer`) stays in memory, as in a saved project.

/** Any value holding ops (a request, an event) as JSON text. */
export function encodeSyncJson(value: unknown): string {
	return JSON.stringify(value, function (this: Record<string, unknown>, key, encoded) {
		const raw = this[key];
		if (raw instanceof Date) return { $date: raw.toISOString() };
		if (key === "buffer" && raw !== null && typeof raw === "object" && !isPlainObject(raw) && !Array.isArray(raw)) return undefined;
		return encoded;
	});
}

export function decodeSyncJson<T>(text: string): T {
	return JSON.parse(text, (_key, value) => {
		if (isPlainObject(value) && typeof value.$date === "string" && Object.keys(value).length === 1) return new Date(value.$date);
		return value;
	}) as T;
}

/** Ops as JSON text. */
export const encodeOps = (ops: TimelineOp[]): string => encodeSyncJson(ops);
/** Ops from `encodeOps` text. */
export const decodeOps = (text: string): TimelineOp[] => decodeSyncJson<TimelineOp[]>(text);

/** Ops that only touch what stays in memory (decoded audio): not sent. */
export const isSyncedOp = (op: TimelineOp): boolean => !(op.op === "element.set" && op.field === "buffer");

/** Every kind of op: ops from a request are checked against it (`applyOps` passes over a kind it does not know). */
export const TIMELINE_OP_KINDS: ReadonlySet<string> = new Set(Object.keys({
	"scene.add": true, "scene.remove": true, "scene.set": true, "scenes.order": true,
	"track.add": true, "track.remove": true, "track.set": true, "tracks.order": true,
	"element.add": true, "element.remove": true, "element.set": true, "element.move": true, "elements.order": true,
} satisfies Record<TimelineOp["op"], true>));

// ---------------------------------------------------------------------------------------------
// Inverse

/** The ops that take back `ops` (in reverse order): applied after them, they give the timeline before. */
export function invertOps(ops: TimelineOp[]): TimelineOp[] {
	return [...ops].reverse().map((op): TimelineOp => {
		switch (op.op) {
			case "scene.add": return { op: "scene.remove", sceneId: op.scene.id, scene: op.scene };
			case "scene.remove": return { op: "scene.add", scene: op.scene, index: op.index };
			case "scene.set": return { ...op, from: op.to, to: op.from };
			case "scenes.order": return { op: "scenes.order", from: op.to, to: op.from };
			case "track.add": return { op: "track.remove", sceneId: op.sceneId, group: op.group, trackId: op.track.id, track: op.track };
			case "track.remove": return { op: "track.add", sceneId: op.sceneId, group: op.group, track: op.track, index: op.index };
			case "track.set": return { ...op, from: op.to, to: op.from };
			case "tracks.order": return { ...op, from: op.to, to: op.from };
			case "element.add": return { op: "element.remove", sceneId: op.sceneId, trackId: op.trackId, elementId: op.element.id, element: op.element };
			case "element.remove": return { op: "element.add", sceneId: op.sceneId, trackId: op.trackId, element: op.element, index: op.index };
			case "element.set": return { ...op, from: op.to, to: op.from };
			case "element.move": return { op: "element.move", sceneId: op.sceneId, elementId: op.elementId, fromTrackId: op.toTrackId, toTrackId: op.fromTrackId, ...(op.fromIndex !== undefined && { index: op.fromIndex }), ...(op.index !== undefined && { fromIndex: op.index }) };
			case "elements.order": return { ...op, from: op.to, to: op.from };
		}
	});
}
