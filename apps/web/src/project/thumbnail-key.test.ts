import { describe, expect, test } from "bun:test";
import type { TScene, TimelineElement } from "@/timeline/types";
import { firstFrameElements } from "./thumbnail-key";

const text = (id: string, startTime: number, duration: number, extra: Record<string, unknown> = {}) =>
	({ id, name: id, type: "text", startTime, duration, trimStart: 0, trimEnd: 0, params: { content: id, fontFamily: id }, ...extra }) as unknown as TimelineElement;
const compound = (id: string, sceneId: string, startTime: number, duration: number, trimStart = 0) =>
	({ id, name: id, type: "compound", sceneId, startTime, duration, trimStart, trimEnd: 0, params: {} }) as unknown as TimelineElement;
const scene = (id: string, overlay: TimelineElement[][], { hiddenTrack = -1 } = {}): TScene => ({
	id, name: id, isMain: id === "root", bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: {
		overlay: overlay.map((elements, index) => ({ id: `${id}-t${index}`, name: `t${index}`, type: "text", hidden: index === hiddenTrack, elements })),
		main: { id: `${id}-main`, name: "Main", type: "video", muted: false, hidden: false, elements: [] },
		audio: [],
	},
} as unknown as TScene);
const ids = (scenes: TScene[]) => firstFrameElements(scenes, "root").map(({ id }) => id).sort();

describe("the clips on a project's card frame", () => {
	test("only clips seen at time 0, not hidden ones or ones on a hidden track", () => {
		expect(ids([scene("root", [
			[text("shown", 0, 10), text("later", 10, 10)],
			[text("hidden", 0, 10, { hidden: true })],
			[text("on-hidden-track", 0, 10)],
		], { hiddenTrack: 2 })])).toEqual(["shown"]);
	});

	test("a compound's clips at its own time, and a scene only a later clip uses is left out", () => {
		expect(ids([
			scene("root", [[compound("card", "inner", 0, 10, 5), compound("outro", "end", 10, 5)]]),
			scene("inner", [[text("at-0", 0, 5), text("at-5", 5, 5)]]),
			scene("end", [[text("end-text", 0, 5)]]),
		])).toEqual(["at-5", "card"]);
	});

	test("two clips of one scene show it at both of their times", () => {
		// A compound split at 5 s, both halves at 0 on two tracks: the right half shows the scene at 5 s.
		expect(ids([
			scene("root", [[compound("left", "inner", 0, 5)], [compound("right", "inner", 0, 5, 5)]]),
			scene("inner", [[text("at-0", 0, 5), text("at-5", 5, 5)]]),
		])).toEqual(["at-0", "at-5", "left", "right"]);
	});

	test("a scene is not entered again inside itself, as the renderer does", () => {
		expect(ids([
			scene("root", [[compound("outer", "loop", 0, 5)]]),
			scene("loop", [[compound("self", "loop", 0, 5), text("inside", 0, 5)]]),
		])).toEqual(["inside", "outer", "self"]);
		// The open scene is not on the stack: a clip of it inside itself is drawn once more.
		expect(ids([scene("root", [[compound("again", "root", 0, 5), text("top", 0, 5)]])])).toEqual(["again", "again", "top", "top"]);
	});

	test("a transition part hidden with its clip is left out", () => {
		expect(ids([scene("root", [
			[text("clip", 0, 10, { hidden: true }), text("part", 0, 1, { transitionOf: "clip" })],
			[text("other", 0, 10), text("other-part", 0, 1, { transitionOf: "other" })],
		])])).toEqual(["other", "other-part"]);
	});
});
