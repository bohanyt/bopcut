import { describe, expect, mock, test } from "bun:test";
import type { Bookmark, SceneTracks, TScene, TextElement, TimelineElement } from "@/timeline";
import { reviewGuard, reviewHolds } from "@/timeline/bookmarks/review";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");
const { snapshotNotes } = await import("./notes");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const caption = (id: string, start: number) =>
	({ id, agentId: `cap-${id}`, type: "text", name: id, startTime: T(start), duration: T(2), trimStart: T(0), trimEnd: T(0), params: { content: id, color: "#ffffff" } }) as unknown as TextElement;
const timeline = (bookmarks: Bookmark[] = []): TScene[] => [{
	id: "main", name: "main", isMain: true, bookmarks, createdAt: new Date(0), updatedAt: new Date(0),
	tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] },
		overlay: [{ id: "t-text", name: "Captions", type: "text", hidden: false, elements: [caption("a", 0), caption("b", 2), caption("c", 4)] }], audio: [] } as unknown as SceneTracks,
} as TScene];
const run = (scenes: TScene[], ops: any[]) =>
	computeAgentDraft({ scenes, rootSceneId: "main", ops, mediaFor: () => undefined, canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, ripple: false });
const element = (scenes: TScene[], id: string) => scenes[0].tracks.overlay[0].elements.find((e) => e.id === id) as TimelineElement | undefined;
const answer = (scenes: TScene[], review: "kept" | "rejected") => [{ ...scenes[0],
	bookmarks: scenes[0].bookmarks.map((b) => ({ ...b, review, resolved: review === "kept" })) }] as TScene[];

describe("a note staged for review holds what it covers until the person answers it (#1243)", () => {
	// The agent recolours b, unsure of it, and stages it for review.
	const staged = run(timeline(), [
		{ op: "set", match: { agentId: "cap-b" }, params: { color: "#ff0000" } },
		{ op: "note", text: "Needs review: b in red?", start: 2, end: 4, match: [{ agentId: "cap-b" }], review: true },
	]);
	const noteId = staged.results[1].id as string;

	test("the note is open for review and says so in the snapshot", () => {
		expect(staged.results.map((result) => result.ok)).toEqual([true, true]);
		expect(staged.scenes[0].bookmarks[0]).toMatchObject({ review: "open", resolved: false, author: "agent", elementIds: ["b"] });
		expect(snapshotNotes(staged.scenes[0], staged.scenes, { width: 1080, height: 1920 }, [])[0]).toMatchObject({ id: noteId, review: "open" });
		expect(run(timeline(), [{ op: "note", text: "x", start: 1, review: "yes" }]).results[0]).toMatchObject({ ok: false, error: "note: review is true or false" });
	});

	test("a note takes one clip as well as a list of them, and says which field is wrong (L079)", () => {
		const one = run(timeline(), [{ op: "note", text: "x", start: 1, match: { agentId: "cap-b" } }]);
		expect(one.scenes[0].bookmarks[0].elementIds).toEqual(["b"]);
		const error = (op: object) => run(timeline(), [{ op: "note", text: "x", start: 1, ...op }]).results[0].error;
		expect([error({ text: " " }), error({ start: undefined }), error({ end: 0.5 }), error({ match: { agentId: "none" } })]).toEqual([
			expect.stringContaining("give text"), expect.stringContaining("start is a second"), expect.stringContaining("end is a second"), expect.stringContaining("item not found"),
		]);
	});

	test("a later pass cannot change, move or remove the held clip, nor cut into it; other clips stay free", () => {
		const later = run(staged.scenes, [
			{ op: "set", match: { agentId: "cap-b" }, params: { color: "#00ff00" } },
			{ op: "set", match: { agentId: "cap-b" }, start: 2.5 },
			{ op: "delete", match: { agentId: "cap-b" } },
			{ op: "cut", start: 2.5, end: 3 },
			{ op: "set", match: { agentId: "cap-a" }, params: { color: "#0000ff" } },
		]);
		expect(later.results.map((result) => result.ok)).toEqual([false, false, false, false, true]);
		expect(later.results[0].error).toBe(`b would change, but it is staged for the person's review (note ${noteId}) until they Keep or Reject it`);
		expect(later.results[1].error).toContain("b would move");
		expect(later.results[2].error).toContain("b would be removed");
		expect(later.results[3].error).toContain("staged for the person's review");
		expect(element(later.scenes, "b")).toMatchObject({ startTime: T(2), params: { color: "#ff0000" } });
		expect(element(later.scenes, "a")?.params.color).toBe("#0000ff");
	});

	test("a cut earlier on the timeline moves the held clip together with its note", () => {
		const cut = run(staged.scenes, [{ op: "cut", start: 0.5, end: 1 }]);
		expect(cut.results[0]).toMatchObject({ ok: true });
		expect(element(cut.scenes, "b")?.startTime).toBe(T(1.5));
		expect(cut.scenes[0].bookmarks[0].time).toBe(T(1.5));
	});

	test("the agent may reply to the note, but only the person resolves it", () => {
		const notes = run(staged.scenes, [
			{ op: "reply-note", id: noteId, text: "Red matches the logo." },
			{ op: "resolve-note", id: noteId },
			{ op: "delete-note", id: noteId },
		]);
		expect(notes.results.map((result) => result.ok)).toEqual([true, false, false]);
		expect(notes.results[1].error).toBe("the person Keeps or Rejects a note staged for review; reply to it instead");
	});

	test("once kept, or rejected for the agent to undo, the clip is free again", () => {
		const kept = run(answer(staged.scenes, "kept"), [{ op: "set", match: { agentId: "cap-b" }, params: { color: "#00ff00" } }]);
		expect(kept.results[0]).toMatchObject({ ok: true });
		const rejected = run(answer(staged.scenes, "rejected"), [
			{ op: "set", match: { agentId: "cap-b" }, params: { color: "#ffffff" } },
			{ op: "resolve-note", id: noteId },
		]);
		expect(rejected.results.map((result) => result.ok)).toEqual([true, true]);
	});

	test("a review without clips holds the clips across its span, or both sides of the splice at its frame", () => {
		const splice = timeline([{ id: "n", time: T(2), note: "Tight cut?", author: "agent", review: "open", resolved: false }]);
		expect(reviewHolds(splice)).toEqual([expect.objectContaining({ noteId: "n", sceneId: "main", elementIds: ["a", "b"] })]);
		const span = timeline([{ id: "n", time: T(3), duration: T(2), note: "B-roll?", author: "agent", review: "open", resolved: false }]);
		expect(reviewHolds(span)[0].elementIds).toEqual(["b", "c"]);
		expect(reviewHolds(timeline([{ id: "n", time: T(2), note: "Done", review: "kept", resolved: true }]))).toEqual([]);
	});

	test("apply_ops of an agent may not set, move or remove a held clip, nor drop or change the review", () => {
		const scenes = staged.scenes;
		const set = { op: "element.set", sceneId: "main", trackId: "t-text", elementId: "b", field: "params.color", from: "#ff0000", to: "#000000" } as const;
		expect(reviewGuard(scenes, set)).toBe(`it is staged for the person's review (note ${noteId}) until they Keep or Reject it`);
		expect(reviewGuard(scenes, { ...set, elementId: "a", from: "#ffffff" })).toBeNull();
		const track = scenes[0].tracks.overlay[0];
		expect(reviewGuard(scenes, { op: "track.remove", sceneId: "main", group: "overlay", trackId: "t-text", track })).not.toBeNull();
		const bookmarks = scenes[0].bookmarks;
		const notes = (to: Bookmark[]) => ({ op: "scene.set", sceneId: "main", field: "bookmarks", from: bookmarks, to }) as const;
		expect(reviewGuard(scenes, notes([]))).not.toBeNull();
		expect(reviewGuard(scenes, notes([{ ...bookmarks[0], resolved: true }]))).not.toBeNull();
		const reply = { id: "r", text: "ok", author: "agent" as const, createdAt: "" };
		expect(reviewGuard(scenes, notes([{ ...bookmarks[0], replies: [reply] }]))).toBeNull();
	});
});
