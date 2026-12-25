import { afterEach, describe, expect, mock, test } from "bun:test";
import type { TProject } from "@/project/types";
import type { Bookmark, TScene, TimelineElement, TimelineTrack } from "@/timeline/types";
import { audio, fixture, getHost, rect, t, text, video } from "@/timeline/__tests__/compound-fixtures";
import { applyOps, decodeOps, diffScenes, encodeOps, invertOps, mergeNoteLists, sameValue, type TimelineOp } from "./ops";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({
	gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false,
}));
const { EditorCore } = await import("@/core");

function setup() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes: TScene[] = fixture();
	getHost(scenes).tracks.audio.push({ id: "t-vo", name: "Voice", type: "audio", muted: false, elements: [audio("take1", 0, 4), audio("take2", 4, 6)] });
	editor.project.setActiveProject({
		project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes, currentSceneId: "main",
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 } },
		} as unknown as TProject,
	});
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	return editor;
}
type Editor = ReturnType<typeof setup>;

/** Diff, apply to `before`, and expect exactly `after`, with no conflict. */
function roundTrip(before: TScene[], after: TScene[]): TimelineOp[] {
	const ops = diffScenes(before, after);
	const { scenes, conflicts } = applyOps(before, ops);
	expect(conflicts).toEqual([]);
	expect(sameValue(scenes, after)).toBe(true);
	// Through JSON as well: the ops are what would be sent to the server and to other tabs.
	const sent = applyOps(before, decodeOps(encodeOps(ops)));
	expect(sent.conflicts).toEqual([]);
	expect(sameValue(sent.scenes, after)).toBe(true);
	// And back: the inverse ops take the edit back exactly.
	const back = applyOps(after, invertOps(ops));
	expect(back.conflicts).toEqual([]);
	expect(sameValue(back.scenes, before)).toBe(true);
	return ops;
}

const VO = { trackId: "t-vo", elementId: "take2" };
const EDITS: [string, (editor: Editor) => void][] = [
	["split a take", (editor) => editor.timeline.splitElements({ elements: [VO], splitTime: t(6) })],
	["split, remove left and close the gap", (editor) => editor.timeline.splitElements({ elements: [VO], splitTime: t(6), retainSide: "right", closeGap: true })],
	["delete clips on two tracks", (editor) => editor.timeline.deleteElements({ elements: [VO, { trackId: "t-text", elementId: "title" }] })],
	["change a param and the timing", (editor) => editor.timeline.updateElements({ updates: [{ ...VO, patch: { startTime: t(5), params: { ...(editor.timeline.getTrackById({ trackId: "t-vo" })!.elements[1] as TimelineElement).params, volume: -6 } } }] })],
	["move a clip to another track", (editor) => editor.timeline.moveElements({ moves: [{ sourceTrackId: "t-vo", targetTrackId: "t-music", elementId: "take1", newStartTime: t(20) }] })],
	["add and remove tracks", (editor) => { editor.timeline.addTrack({ type: "text", index: 0 }); editor.timeline.removeTrack({ trackId: "t-gfx" }); }],
	["mute, hide and lock tracks", (editor) => { editor.timeline.toggleTrackMute({ trackId: "t-music" }); editor.timeline.toggleTrackVisibility({ trackId: "t-text" }); editor.timeline.toggleTrackLock({ trackId: "t-vo" }); }],
	["duplicate clips", (editor) => { editor.timeline.duplicateElements({ elements: [VO, { trackId: "t-main", elementId: "bg" }] }); }],
	["insert a clip", (editor) => editor.timeline.insertElement({ element: { ...text("new-title", 0, 2), id: "new-title" } as never, placement: { mode: "auto" } as never })],
	["group into a compound clip and ungroup it", (editor) => {
		const { compound } = editor.timeline.createCompound({ elements: [{ trackId: "t-text", elementId: "title" }, { trackId: "t-gfx", elementId: "box" }] });
		editor.timeline.ungroupCompound(compound);
	}],
	["group into a compound clip", (editor) => { editor.timeline.createCompound({ elements: [{ trackId: "t-text", elementId: "title" }, VO] }); }],
	["add keyframes", (editor) => editor.timeline.upsertKeyframes({ keyframes: [
		{ ...VO, propertyPath: "volume" as never, time: t(0), value: 0 as never },
		{ ...VO, propertyPath: "volume" as never, time: t(1), value: -12 as never },
	] })],
];

afterEach(() => EditorCore.reset());

describe("timeline ops", () => {
	for (const [name, edit] of EDITS) {
		test(`round trip: ${name}`, () => {
			const editor = setup();
			const before = editor.scenes.getScenes();
			edit(editor);
			const after = editor.scenes.getScenes();
			expect(sameValue(before, after)).toBe(false);
			roundTrip(before, after);
			// Undo is an edit too: the same ops vocabulary carries it back.
			editor.command.undo();
			if (name.includes("and ungroup")) editor.command.undo();
			roundTrip(after, editor.scenes.getScenes());
		});
	}

	test("a change is small: one field of one clip", () => {
		const editor = setup();
		const before = editor.scenes.getScenes();
		editor.timeline.updateElements({ updates: [{ ...VO, patch: { startTime: t(5) } }] });
		const ops = roundTrip(before, editor.scenes.getScenes());
		expect(ops.filter((op) => op.op.startsWith("element"))).toEqual([
			{ op: "element.set", sceneId: "main", trackId: "t-vo", elementId: "take2", field: "startTime", from: t(4), to: t(5) },
		]);
	});

	test("edits of different fields of the same clip merge; the same field conflicts", () => {
		const editor = setup();
		const base = editor.scenes.getScenes();
		const take = editor.timeline.getTrackById({ trackId: "t-vo" })!.elements[1] as TimelineElement;
		// Tab A moves the take, tab B changes its volume, tab C moves it somewhere else; all from the same base.
		const a = diffScenes(base, applyOps(base, [{ op: "element.set", sceneId: "main", trackId: "t-vo", elementId: "take2", field: "startTime", from: t(4), to: t(5) }]).scenes);
		const b = diffScenes(base, applyOps(base, [{ op: "element.set", sceneId: "main", trackId: "t-vo", elementId: "take2", field: "params.volume", from: take.params.volume, to: -6 }]).scenes);
		const c = diffScenes(base, applyOps(base, [{ op: "element.set", sceneId: "main", trackId: "t-vo", elementId: "take2", field: "startTime", from: t(4), to: t(9) }]).scenes);
		const merged = applyOps(applyOps(base, a).scenes, b);
		expect(merged.conflicts).toEqual([]);
		const result = getHost(merged.scenes).tracks.audio.find((track) => track.id === "t-vo")!.elements[1] as TimelineElement;
		expect([result.startTime, result.params.volume]).toEqual([t(5), -6]);
		const late = applyOps(merged.scenes, c);
		expect(late.conflicts.map(({ reason }) => reason)).toEqual(["element startTime changed"]);
		// A change to a clip someone deleted meanwhile is a conflict, not a resurrection.
		const deleted = applyOps(base, [{ op: "element.remove", sceneId: "main", trackId: "t-vo", elementId: "take2", element: take }]).scenes;
		expect(applyOps(deleted, b).conflicts.map(({ reason }) => reason)).toEqual(["no such element"]);
	});
});

describe("changes two writers made from the same timeline", () => {
	const host = (scenes: TScene[]) => getHost(scenes);
	const edited = (edit: (tracks: TScene["tracks"]) => void) => { const scenes = structuredClone(fixture()); edit(host(scenes).tracks); return scenes; };
	const lane = (id: string, elements: unknown[] = []) => ({ id, name: id, type: "graphic", hidden: false, elements }) as never;
	const laneOf = (scenes: TScene[], id: string) => host(scenes).tracks.overlay.find((track) => track.id === id);
	/** What one writer did, then what the other did, both from `base`. */
	const both = (base: TScene[], first: TScene[], second: TScene[]) => applyOps(applyOps(base, diffScenes(base, first)).scenes, diffScenes(base, second));
	/** The box goes to a new track of its own. */
	const boxUp = (tracks: TScene["tracks"]) => {
		const from = tracks.overlay.find((track) => track.id === "t-gfx")!;
		tracks.overlay.unshift(lane("t-new", from.elements.filter(({ id }) => id === "box")));
		from.elements = from.elements.filter(({ id }) => id !== "box") as never;
	};

	test("a clip put on a new track keeps what the other changed on it, and stays away when they deleted it", () => {
		const base = fixture(), moved = edited(boxUp);
		roundTrip(base, moved);
		const named = both(base, edited((tracks) => { tracks.overlay.find((track) => track.id === "t-gfx")!.elements[0].name = "Theirs"; }), moved);
		expect(named.conflicts).toEqual([]);
		expect(laneOf(named.scenes, "t-new")!.elements.map(({ id, name }) => [id, name])).toEqual([["box", "Theirs"]]);
		const deleted = both(base, edited((tracks) => { const track = tracks.overlay.find((each) => each.id === "t-gfx")!; track.elements = track.elements.filter(({ id }) => id !== "box") as never; }), moved);
		expect(deleted.conflicts.map(({ reason }) => reason)).toEqual(["no such element"]);
		expect(laneOf(deleted.scenes, "t-new")!.elements).toEqual([]);
	});

	test("a clip both put on a new track of their own is there once", () => {
		const other = edited((tracks) => { boxUp(tracks); (tracks.overlay[0] as { id: string }).id = "t-other"; });
		const { scenes } = both(fixture(), other, edited(boxUp));
		expect(host(scenes).tracks.overlay.flatMap((track) => (track.elements as TimelineElement[]).filter(({ id }) => id === "box"))).toHaveLength(1);
	});

	test("a track taken away stays for the clip the other put there meanwhile, without its own clips", () => {
		const base = fixture(), gone = edited((tracks) => { tracks.overlay = tracks.overlay.filter((track) => track.id !== "t-gfx"); });
		const { scenes, conflicts } = both(base, edited((tracks) => { (tracks.overlay.find((track) => track.id === "t-gfx")!.elements as TimelineElement[]).push(rect("theirs", 20, 1) as TimelineElement); }), gone);
		expect(conflicts.map(({ reason }) => reason)).toEqual(["the track has other clips"]);
		expect(laneOf(scenes, "t-gfx")!.elements.map(({ id }) => id)).toEqual(["theirs"]);
		// An op that lists the clips it takes along, as an agent sends it, is held to the same.
		const track = laneOf(base, "t-gfx")!;
		expect(applyOps(base, [{ op: "track.remove", sceneId: "main", group: "overlay", trackId: "t-gfx", track }]).conflicts).toEqual([]);
		expect(applyOps(base, [{ op: "track.remove", sceneId: "main", group: "overlay", trackId: "t-gfx", track: { ...track, elements: [] } as TimelineTrack }]).conflicts).toHaveLength(1);
	});

	test("a track the other added stays where they put it when the tracks change order", () => {
		const three = edited((tracks) => { tracks.overlay = [lane("a"), lane("b"), lane("c")]; });
		const withTracks = (...ids: string[]) => { const scenes = structuredClone(three); host(scenes).tracks.overlay = ids.map((id) => lane(id)); return scenes; };
		const order = (scenes: TScene[]) => host(scenes).tracks.overlay.map(({ id }) => id);
		const stored = withTracks("a", "x", "b", "c");
		expect(order(applyOps(stored, diffScenes(three, withTracks("b", "a", "c"))).scenes)).toEqual(["x", "b", "a", "c"]);
		expect(order(applyOps(withTracks("a", "b", "c", "x"), diffScenes(three, withTracks("c", "a", "b"))).scenes)).toEqual(["c", "a", "b", "x"]);
	});
});

describe("timeline ops on random edits", () => {
	// A small seeded generator, so a failure can be replayed.
	function random(seed: number) {
		return () => {
			seed = (seed * 1664525 + 1013904223) % 4294967296;
			return seed / 4294967296;
		};
	}

	function mutate(scenes: TScene[], next: () => number, step: number): TScene[] {
		const result = structuredClone(scenes);
		const scene = result[Math.floor(next() * result.length)];
		const tracks: TimelineTrack[] = [...scene.tracks.overlay, scene.tracks.main, ...scene.tracks.audio];
		const track = tracks[Math.floor(next() * tracks.length)];
		const pick = Math.floor(next() * 9);
		const element = track.elements[Math.floor(next() * track.elements.length)];
		if (pick === 0 && element) (element as { startTime: number }).startTime += t(1);
		else if (pick === 1 && element) element.params = { ...element.params, [`p${step % 3}`]: step };
		else if (pick === 2 && element) track.elements = track.elements.filter((item) => item !== element) as never;
		else if (pick === 3) (track.elements as TimelineElement[]).push(rect(`new-${step}`, step % 10, 1) as TimelineElement);
		else if (pick === 4 && element) {
			const other = tracks[Math.floor(next() * tracks.length)];
			if (other !== track && other.type === track.type) {
				track.elements = track.elements.filter((item) => item !== element) as never;
				(other.elements as TimelineElement[]).unshift(element);
			}
		} else if (pick === 5) scene.tracks.overlay.push({ id: `track-${step}`, name: "New", type: "graphic", hidden: false, elements: [rect(`in-${step}`, 0, 1)] } as never);
		else if (pick === 6 && scene.tracks.overlay.length > 1) scene.tracks.overlay.splice(Math.floor(next() * scene.tracks.overlay.length), 1);
		else if (pick === 7) scene.tracks.overlay.reverse();
		else if (pick === 8) track.elements.reverse();
		if (next() < 0.1) scene.bookmarks = [...scene.bookmarks, { time: t(step % 20) }];
		if (next() < 0.05) result.push({ ...structuredClone(scene), id: `scene-${step}`, isMain: false });
		return result;
	}

	test("diff then apply gives exactly the edited timeline, 300 times", () => {
		const next = random(7);
		let scenes: TScene[] = fixture();
		getHost(scenes).tracks.main.elements.push(video("v2", 10, 5));
		for (let step = 0; step < 300; step++) {
			const after = mutate(scenes, next, step);
			const ops = diffScenes(scenes, after);
			const { scenes: applied, conflicts } = applyOps(scenes, ops);
			if (conflicts.length || !sameValue(applied, after)) {
				throw new Error(`step ${step}: ${JSON.stringify({ conflicts, ops }).slice(0, 2000)}`);
			}
			const back = applyOps(after, invertOps(ops));
			if (back.conflicts.length || !sameValue(back.scenes, scenes)) {
				throw new Error(`step ${step} inverse: ${JSON.stringify({ conflicts: back.conflicts, ops }).slice(0, 2000)}`);
			}
			scenes = after;
		}
	});
});

test("sent ops keep scene times as Dates and text that looks like a date as text", () => {
	const ops: TimelineOp[] = [
		{ op: "scene.set", sceneId: "main", field: "updatedAt", from: new Date(0), to: new Date(1000) },
		{ op: "scene.set", sceneId: "main", field: "bookmarks", from: [], to: [{ time: t(1), createdAt: "2026-11-30T00:00:00.000Z" }] },
	];
	const back = decodeOps(encodeOps(ops));
	expect(back[0]).toEqual(ops[0]);
	expect((back[0] as { to: unknown }).to).toBeInstanceOf(Date);
	expect(((back[1] as { to: { createdAt: unknown }[] }).to)[0].createdAt).toBe("2026-11-30T00:00:00.000Z");
});

describe("notes merged note by note (#1427)", () => {
	const note = (id: string | undefined, extra: Partial<Bookmark> = {}) => ({ ...(id && { id }), time: t(1), note: `note ${id}`, ...extra }) as Bookmark;
	const a = note("a", { author: "agent", review: "open" }), b = note("b", { time: t(2) });
	const kept = { ...a, review: "kept", resolved: true } as Bookmark;
	const replied = { ...b, replies: [{ id: "r1", author: "agent", text: "done", createdAt: "2026-01-01T00:00:00.000Z" }] } as Bookmark;

	test("each writer's changes to different notes stay; a note both changed keeps theirs and is counted", () => {
		expect(mergeNoteLists({ base: [a, b], mine: [kept, b], theirs: [a, replied] })).toEqual({ notes: [kept, replied], lost: 0 });
		// Added and removed notes: theirs removed b, mine added c.
		const c = note("c", { time: t(3) });
		expect(mergeNoteLists({ base: [a, b], mine: [a, b, c], theirs: [a] })).toEqual({ notes: [a, c], lost: 0 });
		// Mine removed a, theirs left it: removed.
		expect(mergeNoteLists({ base: [a, b], mine: [b], theirs: [a, replied] })).toEqual({ notes: [replied], lost: 0 });
		// Both changed b: the same way is no loss; different fields merge (a Keep and a reply on one note).
		expect(mergeNoteLists({ base: [a, b], mine: [a, replied], theirs: [a, replied] })).toEqual({ notes: [a, replied], lost: 0 });
		const edited = { ...b, note: "mine" } as Bookmark;
		expect(mergeNoteLists({ base: [a, b], mine: [a, edited], theirs: [a, replied] })).toEqual({ notes: [a, { ...replied, note: "mine" }], lost: 0 });
		expect(mergeNoteLists({ base: [a, b], mine: [kept, b], theirs: [{ ...a, replies: replied.replies }, b] }))
			.toEqual({ notes: [{ ...kept, replies: replied.replies }, b], lost: 0 });
		// Replies added on both sides are all kept; the same field changed differently keeps theirs.
		const mineReply = { ...b, replies: [{ id: "r2", author: "user", text: "thanks", createdAt: "2026-01-02T00:00:00.000Z" }] } as Bookmark;
		expect(mergeNoteLists({ base: [b], mine: [mineReply], theirs: [replied] })).toEqual({ notes: [{ ...b, replies: [...replied.replies!, ...mineReply.replies!] }], lost: 0 });
		expect(mergeNoteLists({ base: [a, b], mine: [a, edited], theirs: [a, { ...b, note: "theirs" }] })).toEqual({ notes: [a, { ...b, note: "theirs" }], lost: 1 });
		// Only the field both changed keeps theirs: a Keep made with a new text stays beside their text.
		expect(mergeNoteLists({ base: [a], mine: [{ ...kept, note: "mine" } as Bookmark], theirs: [{ ...a, note: "theirs" } as Bookmark] }))
			.toEqual({ notes: [{ ...kept, note: "theirs" }], lost: 1 });
		// Mine removed b while theirs changed it: theirs stays.
		expect(mergeNoteLists({ base: [a, b], mine: [a], theirs: [a, replied] })).toEqual({ notes: [a, replied], lost: 1 });
		// A scene without notes yet.
		expect(mergeNoteLists({ base: undefined, mine: [a], theirs: [b] })).toEqual({ notes: [b, a], lost: 0 });
	});

	test("old notes without an id are told apart by their time; lists that cannot be told apart do not merge", () => {
		const old = note(undefined, { time: t(5) }), older = note(undefined, { time: t(6) });
		expect(mergeNoteLists({ base: [old, older], mine: [{ ...old, resolved: true }, older], theirs: [old, older, a] }))
			.toEqual({ notes: [{ ...old, resolved: true }, older, a], lost: 0 });
		expect(mergeNoteLists({ base: [a], mine: [a, { ...a }], theirs: [a] })).toBeNull();
		expect(mergeNoteLists({ base: [a], mine: "x", theirs: [a] })).toBeNull();
		// Both moved the same old note (its key is its time): not merged, rather than kept twice.
		expect(mergeNoteLists({ base: [old], mine: [{ ...old, time: t(7) }], theirs: [{ ...old, time: t(6) }] })).toBeNull();
		// One side moving an old note is fine, and so is both moving it the same way.
		expect(mergeNoteLists({ base: [old, a], mine: [{ ...old, time: t(7) }, a], theirs: [old, kept] })).toEqual({ notes: [kept, { ...old, time: t(7) }], lost: 0 });
		expect(mergeNoteLists({ base: [old, a], mine: [{ ...old, time: t(7) }, kept], theirs: [{ ...old, time: t(7) }, a] }))
			.toEqual({ notes: [{ ...old, time: t(7) }, kept], lost: 0 });
		// Each side changing a different old note in place matches up by time; the same one, field by field.
		const mineText = { ...old, note: "mine" } as Bookmark, theirText = { ...older, note: "theirs" } as Bookmark;
		expect(mergeNoteLists({ base: [old, older], mine: [mineText, older], theirs: [old, theirText] })).toEqual({ notes: [mineText, theirText], lost: 0 });
		expect(mergeNoteLists({ base: [old], mine: [mineText], theirs: [{ ...old, note: "theirs" } as Bookmark] })).toEqual({ notes: [{ ...old, note: "theirs" }], lost: 1 });
		// One side moves an old note, the other changes another one: both stay.
		expect(mergeNoteLists({ base: [old, older], mine: [{ ...old, time: t(7) }, older], theirs: [old, theirText] }))
			.toEqual({ notes: [theirText, { ...old, time: t(7) }], lost: 0 });
		expect(mergeNoteLists({ base: [old, older], mine: [old, theirText], theirs: [{ ...old, time: t(7) }, older] }))
			.toEqual({ notes: [{ ...old, time: t(7) }, theirText], lost: 0 });
		// One side moves an old note the other changed or removed: it would show twice (or come back), so not merged.
		expect(mergeNoteLists({ base: [old, older], mine: [{ ...old, time: t(7) }, older], theirs: [mineText, older] })).toBeNull();
		expect(mergeNoteLists({ base: [old, older], mine: [mineText, older], theirs: [{ ...old, time: t(7) }, older] })).toBeNull();
		expect(mergeNoteLists({ base: [old, older], mine: [{ ...old, time: t(7) }, older], theirs: [older] })).toBeNull();
		// Each moving another old note: both moves stay. A move with a change in place of the note the other moved: not merged.
		expect(mergeNoteLists({ base: [old, older], mine: [{ ...old, time: t(7) }, older], theirs: [old, { ...older, time: t(8) }] }))
			.toEqual({ notes: [{ ...older, time: t(8) }, { ...old, time: t(7) }], lost: 0 });
		expect(mergeNoteLists({ base: [old, older], mine: [{ ...old, time: t(7) }, theirText], theirs: [old, { ...older, time: t(8) }] })).toBeNull();
		// Notes with an id beside a moved old note merge as usual: a removed one the other changed stays, counted.
		expect(mergeNoteLists({ base: [old, a], mine: [{ ...old, time: t(7) }], theirs: [old, kept] })).toEqual({ notes: [kept, { ...old, time: t(7) }], lost: 1 });
		// A new note with an id is not a moved old note: removing an old note the other changed keeps theirs, counted.
		const c = note("c", { time: t(3) });
		expect(mergeNoteLists({ base: [old, older], mine: [older, c], theirs: [mineText, older] })).toEqual({ notes: [mineText, older, c], lost: 1 });
		// Removals match up by key: each removing another old note, or one removing a note the other changed (theirs stays).
		expect(mergeNoteLists({ base: [old, older], mine: [older], theirs: [old] })).toEqual({ notes: [], lost: 0 });
		expect(mergeNoteLists({ base: [old, older], mine: [older], theirs: [mineText, older] })).toEqual({ notes: [mineText, older], lost: 1 });
	});

	test("a Keep against another writer's Reject keeps the Reject whole: never a rejected note marked resolved", () => {
		const rejected = { ...a, review: "rejected" } as Bookmark;
		expect(mergeNoteLists({ base: [a], mine: [kept], theirs: [rejected] })).toEqual({ notes: [rejected], lost: 1 });
		expect(mergeNoteLists({ base: [a], mine: [rejected], theirs: [kept] })).toEqual({ notes: [kept], lost: 1 });
		// The answer still merges with a change of another field.
		expect(mergeNoteLists({ base: [a], mine: [kept], theirs: [{ ...a, note: "theirs" } as Bookmark] })).toEqual({ notes: [{ ...kept, note: "theirs" }], lost: 0 });
		// Resolving by hand on one side, a Reject on the other: the stored answer stays whole too.
		expect(mergeNoteLists({ base: [a], mine: [{ ...a, resolved: true } as Bookmark], theirs: [rejected] })).toEqual({ notes: [rejected], lost: 1 });
	});

	test("a merge that would leave two notes on one frame is not made", () => {
		const late = note("late", { time: t(1) });
		expect(mergeNoteLists({ base: [b], mine: [b, late], theirs: [a, b] })).toBeNull();
	});

	test("a notes list changed since the op merges when asked; the side stored first wins a note both changed", () => {
		const scenes = fixture();
		const main = scenes[0];
		const withNotes = (bookmarks: Bookmark[]) => scenes.with(0, { ...main, bookmarks });
		const stored = withNotes([a, replied]);
		const keep: TimelineOp = { op: "scene.set", sceneId: main.id, field: "bookmarks", from: [a, b], to: [kept, b] };
		expect(applyOps(stored, [keep]).conflicts.map(({ reason }) => reason)).toEqual(["scene bookmarks changed"]);
		const merged = applyOps(stored, [keep], { notes: "keep-current" });
		expect(merged).toMatchObject({ conflicts: [], notesLost: 0 });
		expect(merged.scenes[0].bookmarks).toEqual([kept, replied]);
		// Another writer's event reaching a tab with an unsaved Keep.
		const reply: TimelineOp = { op: "scene.set", sceneId: main.id, field: "bookmarks", from: [a, b], to: [a, replied] };
		const local = withNotes([kept, b]);
		expect(applyOps(local, [reply], { notes: "take-op" }).scenes[0].bookmarks).toEqual([kept, replied]);
		// Both changed b's text: on the server the stored list stays; in a tab the event (stored first) wins.
		const theirs = { ...b, note: "theirs" } as Bookmark, edited = { ...b, note: "mine" } as Bookmark;
		const mine: TimelineOp = { op: "scene.set", sceneId: main.id, field: "bookmarks", from: [a, b], to: [a, edited] };
		const server = applyOps(withNotes([a, theirs]), [mine], { notes: "keep-current" });
		expect([server.scenes[0].bookmarks, server.notesLost]).toEqual([[a, theirs], 1]);
		const rewrite: TimelineOp = { op: "scene.set", sceneId: main.id, field: "bookmarks", from: [a, b], to: [a, theirs] };
		const tab = applyOps(withNotes([a, edited]), [rewrite], { notes: "take-op" });
		expect([tab.scenes[0].bookmarks, tab.notesLost]).toEqual([[a, theirs], 1]);
		// A tab whose list cannot be merged shows the stored one, rather than skipping it.
		const broken = withNotes([a, { ...a }]);
		const shown = applyOps(broken, [reply], { notes: "take-op" });
		expect([shown.conflicts, shown.scenes[0].bookmarks, shown.notesLost]).toEqual([[], [a, replied], 1]);
		expect(applyOps(broken, [reply], { notes: "keep-current" }).conflicts).toHaveLength(1);
		// Other scene fields still conflict.
		const rename: TimelineOp = { op: "scene.set", sceneId: main.id, field: "name", from: "old", to: "new" };
		expect(applyOps(stored, [rename], { notes: "keep-current" }).conflicts).toHaveLength(1);
	});
});
