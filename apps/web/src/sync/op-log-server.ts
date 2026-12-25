// The server's side of live sync: per project, a numbered log of the timeline ops it accepted, the
// project file kept as their result, and the tabs listening for new ones. Ops are checked against
// the stored timeline (`applyOps`): one whose `from` value changed meanwhile is refused, the rest of
// its batch still applies. A whole-project save from elsewhere (a rename in the project list, an older
// tab, a bundle import) becomes the ops between the timeline the server held and the new one, or nothing
// when only other fields changed. Only when the server did not hold the old timeline (after a restart)
// does it start the numbering over with a reset, so listeners reload instead of applying ops to the
// wrong base.
import { promises as fs } from "node:fs";
import path from "node:path";
import { projectDir, readJson, revision, statFile, withProjectLock } from "@/services/storage/server/files";
import { projectFile, readStoredProject, writeProject } from "@/services/storage/server/projects";
import type { SerializedProject } from "@/services/storage/types";
import { reviewGuard } from "@/timeline/bookmarks/review";
import type { TScene } from "@/timeline/types";
import { getProjectDurationFromScenes } from "@/timeline/scenes";
import { applyOps, decodeSyncJson, diffScenes, encodeSyncJson, isSyncedOp, sameValue, type TimelineOp } from "./ops";
import { storedVersion } from "@/services/storage/migrations/version";
import { scenesFromStored, scenesToStored } from "./stored-scenes";

/** One accepted batch, or a reset (the project file was replaced, so earlier ops no longer apply). */
export type SyncEvent =
	| { seq: number; at: string; tab: string; ops: TimelineOp[] }
	| { seq: number; at: string; reset: true };

/** A refused op of a batch: its index, why, and the stored value it would have replaced. */
export type RefusedOp = { index: number; reason: string; current?: unknown };

/**
 * `logged`: events in the log file, so it is trimmed without reading it on every append. `history`:
 * the timeline after each recent number (objects are shared between them), the base a tab's save is
 * merged from; `fieldsAt`: the project's other fields (see fieldsOf) when each number was reached.
 * `tabFields`: the fields each tab last saved, and what the answer made of them, which is what it still
 * holds (tabs do not hear about other tabs' field changes). `light`: kept for its numbering only (live sync off: nothing merges or
 * applies ops), without the timeline, fields or history, which are read in full when needed.
 */
type State = {
	seq: number; revision: string; scenes: TScene[]; fields: Fields; logged: number; history: Map<number, TScene[]>;
	fieldsAt: Map<number, Fields>; tabFields: Map<string, { sent: Fields; shown: Fields }>; recent: SyncEvent[]; light?: boolean;
};

/** The project's fields besides its timeline (settings, name and the rest), without the ones the server sets. */
type Fields = Record<string, unknown>;
function fieldsOf(entry: SerializedProject): Fields {
	const { scenes: _scenes, metadata, ...rest } = entry;
	const { updatedAt: _updated, duration: _duration, thumbnail: _thumbnail, ...meta } = metadata ?? ({} as SerializedProject["metadata"]);
	return { ...rest, metadata: meta };
}
const isPlainObject = (value: unknown): value is Fields => !!value && typeof value === "object" && !Array.isArray(value);

/**
 * A tab's fields merged into the stored ones. A field it changed since `base` is taken from it (the
 * later change wins); one it did not change keeps the stored value, so a tab that has not seen another
 * tab's rename or settings change does not put the old value back. `shown`: what the answer to its last save made
 * it show instead, which is no change of its own either. Metadata and settings merge per key.
 */
function mergeFields(base: Fields, value: Fields, current: Fields, shown: Fields = base, nested = false): Fields {
	const out: Fields = { ...current };
	for (const key of new Set([...Object.keys(value), ...Object.keys(base)])) {
		if (sameValue(value[key], base[key]) || sameValue(value[key], shown[key])) continue;
		const [was, saved, now, seen] = [base[key], value[key], current[key], shown[key]];
		if (!nested && isPlainObject(was) && isPlainObject(saved) && isPlainObject(now)) out[key] = mergeFields(was, saved, now, isPlainObject(seen) ? seen : was, true);
		else if (saved === undefined) delete out[key];
		else out[key] = saved;
	}
	return out;
}
/** Tabs whose last saved fields are kept; a tab not among them merges from the fields of its base number. */
const MAX_TABS = 64;

/** The writer of the ops a project file replaced from elsewhere comes down to (see load). */
export const FILE_WRITER = "file";

/** At most this many events are kept; a tab behind the oldest one reloads the project. */
export const MAX_LOG_EVENTS = 2000;
/** Timelines kept for merging saves; a tab further behind gets a conflict instead. */
const MAX_HISTORY = 100;

/** Live sync between tabs is on (BOPENCUT_LIVE_SYNC=1): tabs then save through the merge below. */
export const liveSyncEnabled = (env: Record<string, string | undefined> = process.env) => env.BOPENCUT_LIVE_SYNC === "1";

function remember(state: State) {
	state.history.set(state.seq, state.scenes);
	state.fieldsAt.set(state.seq, state.fields);
	while (state.history.size > MAX_HISTORY) state.history.delete(state.history.keys().next().value as number);
	while (state.fieldsAt.size > MAX_HISTORY) state.fieldsAt.delete(state.fieldsAt.keys().next().value as number);
}

// One per server process: route handlers can each get their own copy of this module (the storage
// route merges saves, the sync route streams events), and they must share the projects' state.
const shared = ((globalThis as { __bopcutSync?: { states: Map<string, State>; listeners: Map<string, Set<(event: SyncEvent) => void>> } }).__bopcutSync ??= {
	states: new Map(),
	listeners: new Map(),
});
const { states, listeners } = shared;

const logFile = (id: string) => path.join(projectDir(id), "ops.jsonl");
const headFile = (id: string) => path.join(projectDir(id), "ops-head.json");

async function readLog(id: string): Promise<SyncEvent[]> {
	let text: string;
	try {
		text = await fs.readFile(logFile(id), "utf8");
	} catch {
		return [];
	}
	return text.split("\n").filter(Boolean).flatMap((line) => {
		try {
			return [decodeSyncJson<SyncEvent>(line)];
		} catch {
			return [];
		}
	});
}

const line = (event: SyncEvent) => `${encodeSyncJson(event)}\n`;

async function appendEvent(id: string, state: State, event: SyncEvent): Promise<void> {
	await fs.appendFile(logFile(id), line(event));
	state.logged += 1;
	if (state.logged > MAX_LOG_EVENTS * 1.5) {
		const kept = (await readLog(id)).slice(-MAX_LOG_EVENTS);
		await fs.writeFile(logFile(id), kept.map(line).join(""));
		state.logged = kept.length;
	}
	state.recent.push(event);
	if (state.recent.length > MAX_HISTORY) state.recent.shift();
	for (const listener of listeners.get(id) ?? []) listener(event);
}

const now = () => new Date().toISOString();

/**
 * The stored project and its sync state; a project file replaced since the last op starts a reset. Under
 * the lock. `light`: only the numbering is needed (live sync off), so a project not yet held keeps no
 * decoded timeline; one held light is read in full when a caller needs its timeline.
 */
async function load(id: string, read?: SerializedProject | null, { light = false, readRevision }: {
	light?: boolean;
	/** The revision of `read`, when the caller has it (not hashed again). */
	readRevision?: string;
} = {}): Promise<{ project: SerializedProject; state: State } | null> {
	// Read here, the revision the server remembers for the file is used (readStoredProject).
	const fromFile = read === undefined ? await readStoredProject(id) : null;
	const project: SerializedProject | null = read === undefined ? fromFile?.project ?? null : read;
	if (!project) {
		states.delete(id);
		return null;
	}
	const stored = fromFile?.revision ?? readRevision ?? revision(project);
	let state = states.get(id);
	// The timeline the server held before this read; not when it kept only the numbering.
	const held = state && !state.light ? state.scenes : null;
	if (state?.light && !light) {
		state.light = false;
		state.recent = (await readLog(id)).slice(-MAX_HISTORY);
		// A file replaced since is reset below, with its timeline and fields.
		if (state.revision === stored) {
			state.scenes = scenesFromStored(project.scenes);
			state.fields = fieldsOf(project);
			remember(state);
		}
	}
	if (!state) {
		const events = await readLog(id);
		state = light
			? { seq: events.at(-1)?.seq ?? 0, revision: stored, scenes: [], fields: {}, logged: events.length, history: new Map(), fieldsAt: new Map(), tabFields: new Map(), recent: [], light: true }
			: {
				seq: events.at(-1)?.seq ?? 0, revision: stored, scenes: scenesFromStored(project.scenes), fields: fieldsOf(project), logged: events.length,
				history: new Map(), fieldsAt: new Map(), tabFields: new Map(), recent: events.slice(-MAX_HISTORY),
			};
		states.set(id, state);
		// Logged ops that no longer lead to this file (a whole-project save came after them): a reset.
		if (events.length && (await readJson(headFile(id)))?.revision !== stored) {
			state.seq += 1;
			await appendEvent(id, state, { seq: state.seq, at: now(), reset: true });
			await fs.writeFile(headFile(id), JSON.stringify({ seq: state.seq, revision: stored }));
		}
		if (!state.light) remember(state);
	} else if (state.revision !== stored && held && !state.light) {
		// Replaced from elsewhere while the server held the old timeline: tabs and agents apply the
		// difference as another writer's ops, so their own unsaved changes and Undo stay, and saves based
		// on an earlier number still merge. Only other fields changed (a rename): nothing to apply.
		const scenes = scenesFromStored(project.scenes);
		const ops = diffScenes(held, scenes).filter(isSyncedOp);
		const fields = state.fields;
		state.revision = stored;
		state.scenes = scenes;
		state.fields = fieldsOf(project);
		if (ops.length) {
			state.seq += 1;
			remember(state);
			// The event carries only the timeline: tabs that take it in still hold the other fields as they
			// were, so a save based on it changes only what that tab changed (a new setting stays).
			state.fieldsAt.set(state.seq, fields);
			await appendEvent(id, state, { seq: state.seq, at: now(), tab: FILE_WRITER, ops });
		}
		await fs.writeFile(headFile(id), JSON.stringify({ seq: state.seq, revision: stored }));
	} else if (state.revision !== stored) {
		state.seq += 1;
		state.revision = stored;
		if (!state.light) {
			state.scenes = scenesFromStored(project.scenes);
			state.fields = fieldsOf(project);
			state.history = new Map();
			state.fieldsAt = new Map();
			state.tabFields = new Map();
			remember(state);
		}
		await appendEvent(id, state, { seq: state.seq, at: now(), reset: true });
		await fs.writeFile(headFile(id), JSON.stringify({ seq: state.seq, revision: stored }));
	}
	return { project, state };
}

/** Applies ops one by one to the stored timeline: the ones that still fit, and the refused ones. */
function applyEach(scenes: TScene[], ops: TimelineOp[], { guard, mergeNotes = false }: {
	guard?: (scenes: TScene[], op: TimelineOp) => string | null;
	/** A notes list changed meanwhile by another writer is merged note by note (a tab's save; see applyOps). */
	mergeNotes?: boolean;
} = {}): { scenes: TScene[]; accepted: TimelineOp[]; refused: RefusedOp[]; notesLost: number } {
	const accepted: TimelineOp[] = [];
	const refused: RefusedOp[] = [];
	let notesLost = 0;
	ops.forEach((op, index) => {
		if (!isSyncedOp(op)) return;
		const blocked = guard?.(scenes, op);
		if (blocked) {
			refused.push({ index, reason: blocked, current: currentValue(scenes, op) });
			return;
		}
		const result = applyOps(scenes, [op], mergeNotes ? { notes: "keep-current" } : {});
		if (result.conflicts.length) {
			refused.push({ index, reason: result.conflicts[0].reason, current: currentValue(scenes, op) });
			return;
		}
		notesLost += result.notesLost;
		// A merged notes list is logged as what was stored and what it became, so other tabs apply it as is;
		// one that keeps the stored list (the same notes changed by both) changes nothing.
		const stored = op.op === "scene.set" ? currentValue(scenes, op) : undefined;
		if (op.op === "scene.set" && !sameValue(stored, op.from)) {
			const merged = currentValue(result.scenes, op);
			if (!sameValue(merged, stored)) accepted.push({ ...op, from: stored, to: merged });
		} else accepted.push(op);
		scenes = result.scenes;
	});
	return { scenes, accepted, refused, notesLost };
}

/** A scene whose stored notes differ from the ones a save carried: what the tab sent, and what is stored now. */
export type MergedNotes = { sceneId: string; sent: unknown; stored: unknown };

/**
 * The scenes of a save whose stored notes list, after the merge, is not the one the save carried: merged
 * with another writer's notes, another writer's change the save did not touch, or a refused list. The tab
 * takes each with its own later changes on top (see sync-client), so it never saves an old list again
 * on top of a change it has not seen.
 */
function notesToFollow(sent: TScene[], stored: TScene[]): MergedNotes[] {
	const now = new Map(stored.map((scene) => [scene.id, scene]));
	return sent.flatMap((scene) => {
		const storedScene = now.get(scene.id);
		if (!storedScene || sameValue(storedScene.bookmarks ?? [], scene.bookmarks ?? [])) return [];
		return [{ sceneId: scene.id, sent: scene.bookmarks ?? [], stored: storedScene.bookmarks ?? [] }];
	});
}

/** Writes the accepted ops' result, numbers them and tells the listeners. Under the lock. */
async function commit(id: string, state: State, value: SerializedProject, current: SerializedProject, scenes: TScene[], tab: string, accepted: TimelineOp[]) {
	const written = {
		...value,
		scenes: scenesToStored(scenes),
		version: storedVersion(value.version, scenes),
		metadata: { ...value.metadata, duration: getProjectDurationFromScenes({ scenes }), updatedAt: now() },
	};
	state.revision = await writeProject(id, written, current);
	state.scenes = scenes;
	state.fields = fieldsOf(written);
	state.seq += 1;
	remember(state);
	await fs.writeFile(headFile(id), JSON.stringify({ seq: state.seq, revision: state.revision }));
	await appendEvent(id, state, { seq: state.seq, at: now(), tab, ops: accepted });
}

export type MergedSave =
	| {
		revision: string; seq: number; refused: (RefusedOp & { op: TimelineOp })[]; missed: SyncEvent[]; wrote: boolean;
		/** Scenes whose stored notes differ from the save's (notesToFollow), and how many of the tab's note changes lost to the stored ones. */
		notes?: MergedNotes[]; notesLost?: number;
		/**
		 * What another tab changed that this tab did not have: the stored name (`was`: the one the tab saved)
		 * and the stored settings (`settingsWas`: the ones the tab saved). Only the parts that differ.
		 */
		project?: { name?: string; was?: unknown; settings?: Fields; settingsWas?: unknown };
	}
	| { reload: true; revision: string | null };

/**
 * A tab's whole-project save, made from the timeline after event `base`: its timeline changes are the
 * diff from that timeline, applied to the stored one with the usual checks, so changes other tabs made
 * meanwhile stay. Of the other fields (settings, name), the ones the tab changed are taken from the save
 * (see mergeFields). When the base is no longer known (too old, or before a reset) the tab reloads. The
 * caller holds the project lock.
 */
export async function mergeSaveLocked(id: string, { base, tab, value, current, currentRevision }: {
	base: number; tab: string; value: SerializedProject; current: SerializedProject | null;
	/** The revision of `current`, as the save route read it. */
	currentRevision?: string;
}): Promise<MergedSave> {
	const loaded = await load(id, current, { readRevision: currentRevision });
	if (!loaded) return { reload: true, revision: null };
	const { project, state } = loaded;
	const from = state.history.get(base);
	if (!from) return { reload: true, revision: state.revision };
	const saved = scenesFromStored(value.scenes);
	const ops = diffScenes(from, saved);
	const { scenes, accepted, refused, notesLost } = applyEach(state.scenes, ops, { mergeNotes: true });
	const notes = notesToFollow(saved, scenes);
	const mergedNotes = { ...(notes.length && { notes }), ...(notesLost && { notesLost }) };
	const withRefused = refused.map((entry) => ({ ...entry, op: ops[entry.index] }));
	// What the tab had for the other fields: what it saved last, else what they were at its base.
	const tabFields = fieldsOf(value);
	const last = state.tabFields.get(tab);
	const merged = mergeFields(last?.sent ?? state.fieldsAt.get(base) ?? fieldsOf(project), tabFields, fieldsOf(project), last?.shown);
	state.tabFields.delete(tab);
	if (state.tabFields.size >= MAX_TABS) state.tabFields.delete(state.tabFields.keys().next().value as string);
	const { metadata: mergedMetadata, ...mergedRest } = merged as Fields & { metadata: Fields };
	const { updatedAt, duration, thumbnail } = value.metadata;
	value = {
		...mergedRest, scenes: value.scenes,
		metadata: { ...mergedMetadata, updatedAt, duration, ...(thumbnail !== undefined && { thumbnail }) },
	} as SerializedProject;
	const fieldsChanged = !sameValue(merged, fieldsOf(project));
	const storedName = (merged.metadata as Fields | undefined)?.name;
	const tabName = (tabFields.metadata as Fields | undefined)?.name;
	const follow: NonNullable<Extract<MergedSave, { wrote: boolean }>["project"]> = {};
	if (typeof storedName === "string" && storedName !== tabName) Object.assign(follow, { name: storedName, was: tabName });
	if (isPlainObject(merged.settings) && !sameValue(merged.settings, tabFields.settings)) Object.assign(follow, { settings: merged.settings, settingsWas: tabFields.settings ?? null });
	const renamed = Object.keys(follow).length ? { project: follow } : {};
	state.tabFields.set(tab, { sent: tabFields, shown: {
		...tabFields,
		...("name" in follow && { metadata: { ...(tabFields.metadata as Fields), name: follow.name } }),
		...("settings" in follow && { settings: follow.settings }),
	} });
	// Other tabs' events the save was not based on: the tab applies them with the answer, so it can count
	// this save's number at once (its next save then does not come from before its own changes).
	const missed = () => state.recent.filter((event) => event.seq > base && !("tab" in event && event.tab === tab));
	if (!accepted.length && !fieldsChanged) return { revision: state.revision, seq: state.seq, refused: withRefused, missed: missed(), wrote: false, ...renamed, ...mergedNotes };
	if (accepted.length) {
		await commit(id, state, value, project, scenes, tab, accepted);
	} else {
		const written = { ...value, scenes: project.scenes, metadata: { ...value.metadata, duration: project.metadata.duration } };
		state.revision = await writeProject(id, written, project);
		// Not a new number: a tab based on this number from before keeps that number's fields as its base.
		state.fields = fieldsOf(written);
		await fs.writeFile(headFile(id), JSON.stringify({ seq: state.seq, revision: state.revision }));
	}
	return { revision: state.revision, seq: state.seq, refused: withRefused, missed: missed(), wrote: true, ...renamed, ...mergedNotes };
}

/** The number of the last event of the project (0 when it has none), for a tab that opens it. */
export async function syncHead(id: string): Promise<number | null> {
	return withProjectLock(id, async () => (await load(id))?.state.seq ?? null);
}

/** Whether the project exists, without reading it (a tab opening it while live sync is off). */
export async function syncProjectExists(id: string): Promise<boolean> {
	return !!(await statFile(projectFile(id)));
}

/**
 * Applies a tab's ops to the stored timeline. The accepted ones are written to the project file,
 * logged under the next number, and sent to every listener of the project (the sender included).
 */
export async function postOps(id: string, { tab, ops, actor = "person", force = false, reviewed = false }: {
	tab: string;
	ops: TimelineOp[];
	/** An agent's ops keep the person's edits (`agentGuard`, unless `force`) and what they staged for review (`reviewGuard`). */
	actor?: "person" | "agent";
	force?: boolean;
	/** The ops come from a draft the engine already held to the open reviews, as a whole: a cut may move a held clip with its note. */
	reviewed?: boolean;
}): Promise<{ seq: number; refused: RefusedOp[] } | null> {
	return withProjectLock(id, async () => {
		const loaded = await load(id);
		if (!loaded) return null;
		const { project, state } = loaded;
		const guard = actor === "agent" ? (current: TScene[], op: TimelineOp) =>
			(reviewed ? null : reviewGuard(current, op)) ?? (force ? null : agentGuard(current, op)) : undefined;
		const applied = applyEach(state.scenes, ops, { guard });
		if (!applied.accepted.length) return { seq: state.seq, refused: applied.refused };
		// What follows a property of a clip these ops changed goes along, whoever's clip it is.
		const { scenesUpToDate } = await import("@/timeline/property-follow");
		const scenes = scenesUpToDate(applied.scenes);
		const accepted = [...applied.accepted, ...diffScenes(applied.scenes, scenes)];
		const refused = scenes === applied.scenes ? applied.refused : applied.refused.filter(({ index }) => {
			const op = ops[index];
			return !("to" in op) || !sameValue(currentValue(scenes, op), op.to);
		});
		await commit(id, state, project, project, scenes, tab, accepted);
		return { seq: state.seq, refused };
	});
}

/** The human-edit mark (`humanFields`) an element field belongs to. */
function humanPathOf(field: string): string | null {
	if (field === "startTime") return "start";
	if (field === "duration" || field === "trimStart" || field === "retime" || field === "caption" || field === "angle") return field;
	if (field.startsWith("params.")) return field;
	if (field === "animations") return "keyframes.";
	return null;
}

/**
 * As agent drafts do: on an element an agent made, a field the person changed (its `humanFields`) is
 * theirs, and so is the track it sits on once they moved it. Elements the person made carry no marks.
 */
function agentGuard(scenes: TScene[], op: TimelineOp): string | null {
	if (op.op !== "element.set" && op.op !== "element.move" && op.op !== "element.remove") return null;
	const scene = scenes.find((entry) => entry.id === op.sceneId);
	const trackId = op.op === "element.move" ? op.fromTrackId : op.trackId;
	const track = scene && [...scene.tracks.overlay, scene.tracks.main, ...scene.tracks.audio].find((entry) => entry.id === trackId);
	const element = track?.elements.find((entry) => entry.id === op.elementId);
	if (!element?.agentId || !element.humanFields?.length) return null;
	const marks = element.humanFields;
	if (op.op === "element.move") return marks.includes("track") ? "the person moved this clip to its track; force:true when they agreed" : null;
	if (op.op === "element.remove") return "the person changed this clip; force:true when they agreed";
	const path = humanPathOf(op.field);
	if (!path) return null;
	const taken = path.endsWith(".") ? marks.some((mark) => mark.startsWith(path)) : marks.includes(path);
	return taken ? `the person changed ${path.endsWith(".") ? "its keyframes" : path}; force:true when they agreed` : null;
}

/** What a refused `set` would have replaced, so the tab can show the stored value again. */
function currentValue(scenes: TScene[], op: TimelineOp): unknown {
	if (op.op !== "element.set" && op.op !== "track.set" && op.op !== "scene.set") return undefined;
	const scene = scenes.find((entry) => entry.id === op.sceneId);
	if (!scene) return undefined;
	if (op.op === "scene.set") return (scene as unknown as Record<string, unknown>)[op.field];
	const track = [...scene.tracks.overlay, scene.tracks.main, ...scene.tracks.audio].find((entry) => entry.id === op.trackId);
	if (!track) return undefined;
	if (op.op === "track.set") return (track as unknown as Record<string, unknown>)[op.field];
	const element = (track.elements as unknown as Record<string, unknown>[]).find((entry) => entry.id === op.elementId);
	if (!element) return undefined;
	return op.field.startsWith("params.") ? (element.params as Record<string, unknown> | undefined)?.[op.field.slice(7)] : element[op.field];
}

/** The stored timeline as it was after event `seq`, while that is still remembered (the last events), else null. */
export async function syncScenesAt(id: string, seq: number): Promise<TScene[] | null> {
	return withProjectLock(id, async () => (await load(id))?.state.history.get(seq) ?? null);
}

/** The stored timeline and the number of its last event, for an agent that writes ops based on it. */
export async function syncSnapshot(id: string): Promise<{ seq: number; scenes: TScene[] } | null> {
	return withProjectLock(id, async () => {
		// With live sync off nothing applies ops: only the numbering is kept, and the timeline is the file's.
		const loaded = await load(id, undefined, { light: !liveSyncEnabled() });
		if (!loaded) return null;
		return { seq: loaded.state.seq, scenes: loaded.state.light ? scenesFromStored(loaded.project.scenes) : loaded.state.scenes };
	});
}

/** Events after `after`; null when the log no longer reaches back that far (the tab reloads instead). */
export async function eventsAfter(id: string, after: number): Promise<SyncEvent[] | null> {
	return withProjectLock(id, async () => {
		const loaded = await load(id, undefined, { light: !liveSyncEnabled() });
		if (!loaded) return null;
		if (after >= loaded.state.seq) return [];
		const events = await readLog(id);
		const first = events[0]?.seq;
		if (first === undefined || first > after + 1) return null;
		return events.filter((event) => event.seq > after);
	});
}

/** Calls `listener` with each new event of the project until the returned function is called. */
export function listen(id: string, listener: (event: SyncEvent) => void): () => void {
	let set = listeners.get(id);
	if (!set) listeners.set(id, set = new Set());
	set.add(listener);
	return () => {
		set.delete(listener);
		if (!set.size && listeners.get(id) === set) listeners.delete(id);
	};
}

/** For tests: forget cached projects and listeners. */
export function resetSyncStates() {
	states.clear();
	listeners.clear();
}

/** For tests: the projects whose timelines are kept decoded (not the light ones, kept for their numbering only). */
export const syncStateIds = (): string[] => [...states].filter(([, state]) => !state.light).map(([id]) => id);
