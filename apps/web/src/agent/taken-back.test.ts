import { describe, expect, mock, test } from "bun:test";
import type { Bookmark, SceneTracks, TScene, TimelineElement, TimelineTrack } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");
const { takenBack } = await import("./taken-back");
const { cutsIn } = await import("./draft-cuts");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const text = (id: string, start: number, length = 2, extra: object = {}) => ({
	id, agentId: id, type: "text", name: id, startTime: T(start), duration: T(length), trimStart: T(0), trimEnd: T(0), params: { content: id, color: "#ffffff" }, ...extra,
}) as unknown as TimelineElement;
const track = (id: string, elements: TimelineElement[]) => ({ id, name: id, type: "text", hidden: false, elements }) as unknown as TimelineTrack;
const note = (id: string, at: number) => ({ id, time: T(at), note: id }) as Bookmark;
const timeline = (lanes: Record<string, TimelineElement[]>, bookmarks: Bookmark[] = []): TScene[] => [{
	id: "main", name: "main", isMain: true, bookmarks, createdAt: new Date(0), updatedAt: new Date(0),
	tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, overlay: Object.entries(lanes).map(([id, elements]) => track(id, elements)), audio: [] } as unknown as SceneTracks,
} as TScene];
/** What each draft cut, and whether clips moved up behind its edits, by the scenes it made. */
const made = new WeakMap<TScene[], { cuts: ReturnType<typeof cutsIn>; ripple: boolean }>();
const run = (scenes: TScene[], ops: object[], ripple = false) => {
	const { scenes: after, results } = computeAgentDraft({ scenes, rootSceneId: "main", ops: ops as never, mediaFor: () => undefined, canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, ripple });
	expect(results.filter((result) => !result.ok)).toEqual([]);
	made.set(after, { cuts: cutsIn(results), ripple });
	return after;
};
const review = (start: number, more: object = {}) => ({ op: "note", text: "Sure?", start, review: true, ...more });
const noteOf = (scenes: TScene[], at = 0) => scenes[0].bookmarks.filter((each) => each.review)[at].id as string;
const back = (before: TScene[], after: TScene[], now = after, { isOnlyEdit = false, at = 0, sceneId = "main" } = {}) => takenBack({ draft: { before, after, rootSceneId: "main", cuts: [], ripple: false, ...made.get(after), isOnlyEdit }, now, noteId: noteOf(after, at), sceneId, frame: T(1 / 30) });
/** The clips of each track: what they are, and from when to when (s). */
const shown = (result: ReturnType<typeof takenBack> | TScene[]) => {
	if ("waits" in result) return result.waits;
	const [{ tracks }] = "scenes" in result ? result.scenes : result;
	return Object.fromEntries(tracks.overlay.map(({ id, elements }) => [id, elements.map(({ name, startTime, duration }) => `${name} ${startTime / T(1)}-${(startTime + duration) / T(1)}`)]));
};
const change = (scenes: TScene[], id: string, patch: object): TScene[] => scenes.map((scene) => ({ ...scene, tracks: { ...scene.tracks, overlay: scene.tracks.overlay.map((lane) => ({ ...lane, elements: (lane.elements as TimelineElement[]).map((element) => (element.id === id ? { ...element, ...patch } : element)) })) } }) as TScene);
const colour = (result: ReturnType<typeof takenBack>, id: string) => ("scenes" in result ? result.scenes[0].tracks.overlay.flatMap(({ elements }) => elements as TimelineElement[]).find((element) => element.id === id)?.params.color : result.waits);

const RED = { params: { color: "#ff0000" } };

describe("a rejected edit is taken back by itself", () => {
	const captions = () => timeline({ text: [text("a", 0), text("b", 2), text("c", 4)] });

	test("a look: that clip alone, with what the draft did elsewhere and what came since left as they are", () => {
		const before = captions();
		const after = run(before, [{ op: "set", match: { agentId: "a" }, ...RED }, { op: "set", match: { agentId: "b" }, ...RED }, { op: "cut", start: 5, end: 5.5 }, review(2, { end: 4, match: [{ agentId: "b" }] })]);
		const now = change(after, "b", { opacity: 0.5 });
		const result = back(before, after, now);
		expect([colour(result, "a"), colour(result, "b")]).toEqual(["#ff0000", "#ffffff"]);
		expect(shown(result)).toEqual({ text: ["a 0-2", "b 2-4", "c 4-5", "c 5-5.5"] });
		if (!("scenes" in result)) throw new Error(result.waits);
		expect(result.scenes[0].tracks.overlay[0].elements[1]).toMatchObject({ opacity: 0.5 });
		expect(result.scenes[0].bookmarks).toMatchObject([{ review: "rejected", resolved: true }]);
	});

	test("a look of a clip that the draft then cut: every piece of it, but not a look one piece got by itself", () => {
		const colours = (result: ReturnType<typeof back>) => ("scenes" in result ? result.scenes[0].tracks.overlay[0].elements.map(({ name, params }) => `${name} ${params.color}`) : result.waits);
		const cut = { op: "cut", start: 0.5, end: 1 }, red = { op: "set", match: { agentId: "a" }, ...RED }, sure = review(0, { end: 0.5, match: [{ agentId: "a" }] });
		const before = captions();
		for (const ops of [[red, cut, sure], [red, { op: "set", match: { agentId: "b" }, ...RED }, cut, sure]]) {
			const after = run(before, ops);
			expect(colours(back(before, after))).toEqual(["a #ffffff", "a #ffffff", ops.length > 3 ? "b #ff0000" : "b #ffffff", "c #ffffff"]);
		}
		const after = run(before, [cut, red, sure]);
		expect(after[0].tracks.overlay[0].elements.map(({ params }) => params.color)).toEqual(["#ff0000", "#ffffff", "#ffffff", "#ffffff"]);
		expect(colours(back(before, after))).toEqual(["a #ffffff", "a #ffffff", "b #ffffff", "c #ffffff"]);
		// Both pieces, and the second one changed since: not half of it.
		const both = run(before, [red, cut, sure]), piece = both[0].tracks.overlay[0].elements[1].id;
		expect(colours(back(before, both, change(both, piece, { params: { content: "a", color: "#00ff00" } })))).toBe("changed");
	});

	test("not one that was changed or moved since, one that is locked, or one it does not know", () => {
		const before = captions();
		const after = run(before, [{ op: "set", match: { agentId: "b" }, ...RED, start: 2.5, duration: 1 }, review(2.5, { end: 3.5, match: [{ agentId: "b" }] })]);
		expect(shown(back(before, after))).toEqual({ text: ["a 0-2", "b 2-4", "c 4-6"] });
		expect(shown(back(before, after, change(after, "b", { params: { content: "b", color: "#00ff00" } })))).toBe("changed");
		expect(shown(back(before, after, change(after, "b", { startTime: T(2.7) })))).toBe("changed");
		expect(shown(back(before, after, change(after, "c", { startTime: T(3.5) })))).toBe("changed");
		expect(shown(back(before, after, change(after, "b", { locked: true })))).toBe("locked");
		expect(takenBack({ draft: { before, after, rootSceneId: "main", cuts: [], ripple: false, isOnlyEdit: true }, now: after, noteId: "another", sceneId: "main", frame: 1 })).toEqual({ waits: "unknown" });
		// A note about a spot where the draft changed nothing.
		const spot = run(before, [review(1)]);
		expect(shown(back(before, spot))).toBe("unknown");
	});

	test("a clip it put in, with the track it made, unless something else stands there now", () => {
		const before = timeline({ text: [text("a", 0, 10)] });
		const after = run(before, [{ op: "set", match: { agentId: "a" }, ...RED }, { op: "add", track: { name: "B-roll", type: "text" }, element: { type: "text", agent_id: "new", name: "new", start: 3, duration: 2, text: "new" } }, review(3, { end: 5, match: [{ agentId: "new" }] })]);
		expect(after[0].tracks.overlay).toHaveLength(2);
		expect(shown(back(before, after))).toEqual({ text: ["a 0-10"] });
		const made = after[0].tracks.overlay.find(({ name }) => name === "B-roll")!;
		const now = [{ ...after[0], tracks: { ...after[0].tracks, overlay: after[0].tracks.overlay.map((lane) => (lane === made ? { ...lane, elements: [...lane.elements, text("mine", 6)] } : lane)) } }] as TScene[];
		expect(shown(back(before, after, now))).toEqual({ text: ["a 0-10"], [made.id]: ["mine 6-8"] });
	});

	test("a clip it put in and then cut, with both pieces", () => {
		const before = captions(), clip = { op: "add", track: { name: "B-roll", type: "text" }, element: { type: "text", agent_id: "new", name: "new", start: 1, duration: 3, text: "new" } };
		const after = run(before, [clip, { op: "cut", start: 2, end: 3 }, review(1, { end: 2, match: [{ agentId: "new" }] })]);
		const [lane] = after[0].tracks.overlay.filter(({ name }) => name === "B-roll");
		expect(lane.elements.map(({ agentId }) => agentId)).toEqual(["new", "new~after"]);
		expect(shown(back(before, after))).toEqual({ text: ["a 0-2", "b 2-3", "c 3-5"] });
	});

	describe("a cut", () => {
		const long = () => timeline({ talk: [text("intro", 0, 6), text("talk", 6, 14), text("end", 20)], words: [text("one", 1), text("gone", 10.5, 1), text("late", 14)] }, [note("inside", 11), note("behind", 16)]);
		const cut = { op: "cut", start: 10, end: 12 };
		const whole = shown(long());
		const add = (name: string, start: number) => ({ op: "add", track: { name: "words", type: "text" }, element: { agent_id: name, name, start, duration: 1, text: "x" } });

		test("opens again, with the clips and notes behind it where they were", () => {
			const before = long(), after = run(before, [cut, review(9.9, { end: 10.1 })]);
			expect(shown(after)).toEqual({ talk: ["intro 0-6", "talk 6-10", "talk 10-18", "end 18-20"], words: ["one 1-3", "late 12-14"] });
			for (const isOnlyEdit of [true, false]) {
				const result = back(before, after, after, { isOnlyEdit });
				expect(shown(result)).toEqual(whole);
				if ("scenes" in result) expect(result.scenes[0].bookmarks.map(({ id, time }) => [id === noteOf(after) ? "review" : id, time / T(1)])).toEqual([["review", 9.9], ["inside", 11], ["behind", 16]]);
			}
		});

		test("next to another edit of the draft, which stays", () => {
			const before = long(), after = run(before, [{ op: "set", match: { agentId: "one" }, ...RED }, { op: "set", match: { agentId: "late" }, ...RED }, cut, review(9.9, { end: 10.1 })]);
			const result = back(before, after);
			expect(shown(result)).toEqual(whole);
			expect([colour(result, "one"), colour(result, "late")]).toEqual(["#ff0000", "#ff0000"]);
		});

		test("where an earlier one moved it since, and not where one went through a side of it", () => {
			const before = long(), after = run(before, [cut, review(9.9, { end: 10.1 })]);
			const now = run(after, [{ op: "cut", start: 4, end: 5 }]);
			expect(shown(back(before, after, now))).toEqual({ talk: ["intro 0-4", "intro 4-5", "talk 5-19", "end 19-21"], words: ["one 1-3", "gone 9.5-10.5", "late 13-15"] });
			expect(shown(back(before, after, change(after, "talk", { duration: T(3) })))).toBe("changed");
		});

		test("with what came behind it since, and not what came before it", () => {
			const before = long(), after = run(before, [cut, review(9.9, { end: 10.1 })]);
			const now = run(after, [add("early", 5), add("later", 15), { op: "note", text: "mine", start: 17 }]);
			const result = back(before, after, now);
			expect(shown(result)).toMatchObject({ words: expect.arrayContaining(["one 1-3", "early 5-6", "gone 10.5-11.5", "late 14-16", "later 17-18"]) });
			if ("scenes" in result) expect(result.scenes[0].bookmarks.find((each) => each.note === "mine")?.time).toBe(T(19));
			// So does one that was moved there by hand, and one of the draft itself.
			expect(shown(back(before, after, change(after, "one", { startTime: T(15) })))).toMatchObject({ words: expect.arrayContaining(["one 17-19"]) });
			const more = run(before, [cut, add("extra", 15), review(9.9, { end: 10.1 })]);
			expect(shown(back(before, more))).toMatchObject({ words: expect.arrayContaining(["extra 17-18"]) });
		});

		test("one of several, with the others left as they are, whichever was made first", () => {
			const before = long(), [late, early] = [{ op: "cut", start: 16, end: 17 }, { op: "cut", start: 7, end: 8 }];
			// Cuts through one clip: the pieces around the opened one become one again, with the piece after the next cut apart.
			const others = { talk: ["intro 0-6", "talk 6-7", "talk 7-15", "talk 15-18", "end 18-20"], words: ["one 1-3", "gone 9.5-10.5", "late 13-15"] };
			for (const cuts of [[late, cut, early], [early, { op: "cut", start: 9, end: 11 }, { op: "cut", start: 13, end: 14 }]]) {
				const after = run(before, [...cuts, review(8.9, { end: 9.1 })]);
				expect(shown(after)).toEqual({ talk: ["intro 0-6", "talk 6-7", "talk 7-9", "talk 9-13", "talk 13-16", "end 16-18"], words: ["one 1-3", "late 11-13"] });
				expect(shown(back(before, after))).toEqual(others);
			}
		});

		test("all of those under one note, and a place where two met as one", () => {
			const before = long();
			const under = run(before, [cut, { op: "cut", start: 14, end: 15 }, review(9, { end: 16 })]);
			expect(shown(back(before, under))).toEqual(whole);
			const met = run(before, [cut, { op: "cut", start: 10, end: 11 }, review(9.9, { end: 10.1 })]);
			expect(shown(back(before, met))).toEqual(whole);
		});

		test("not one that also took what the draft had put there, nor one beside another change under its note", () => {
			const before = long();
			const added = run(before, [add("extra", 11.5), cut, review(9.9, { end: 10.1 })]);
			expect(shown(back(before, added))).toBe("linked");
			const beside = run(before, [{ op: "set", match: { agentId: "talk" }, ...RED }, cut, review(9.9, { end: 10.1 })]);
			expect(shown(back(before, beside))).toBe("linked");
			// Where the note names the clip, that is what it is about.
			const named = run(before, [cut, { op: "set", match: { agentId: "late" }, ...RED }, review(12, { end: 14, match: [{ agentId: "late" }] })]);
			expect([shown(back(before, named)), colour(back(before, named), "late")]).toEqual([shown(named), "#ffffff"]);
		});
	});

	test("a cut of the end, when that is all the draft did", () => {
		const before = timeline({ talk: [text("talk", 0, 20), text("end", 20)] }), after = run(before, [{ op: "cut", start: 18, end: 22 }, review(17.5)]);
		expect(shown(back(before, after, after, { isOnlyEdit: true }))).toEqual({ talk: ["talk 0-20", "end 20-22"] });
		expect(shown(back(before, after))).toBe("unknown");
		const now = change(after, "talk", { locked: true });
		expect(shown(back(before, after, now, { isOnlyEdit: true }))).toBe("locked");
	});

	const ONLY: Record<string, object> = {
		"deleted, with those behind it moved up": { op: "delete", match: { agentId: "b" } },
		"moved to another place": { op: "set", match: { agentId: "b" }, start: 8 },
		"replaced": { op: "replace", match: { agentId: "b" }, element: { agent_id: "b", name: "b", text: "other" } },
		"replaced on a track of its own": { op: "replace", match: { agentId: "b" }, element: { agent_id: "b", name: "b", text: "b" }, track: { name: "Other", type: "text" } },
		"made into a compound clip": { op: "group", name: "Both", match: [{ agentId: "a" }, { agentId: "b" }] },
		"animated": { op: "animate", match: { agentId: "b" }, in: "pop" },
		"following another": { op: "set", match: { agentId: "b" }, rules: { "transform.positionY": { kind: "follow", to: "a" } } },
	};
	test.each(Object.keys(ONLY))("the only edit of a draft goes back whole: a clip %s", (name) => {
		const before = timeline({ text: [text("a", 0), text("b", 2), text("c", 4)], more: [text("d", 1, 7)] }, [note("early", 1), note("late", 5)]);
		const after = run(before, [ONLY[name], review(2)], true);
		expect(after[0].tracks).not.toEqual(before[0].tracks);
		const result = back(before, after, after, { isOnlyEdit: true });
		if (!("scenes" in result)) throw new Error(result.waits);
		expect(result.scenes.map(({ id, tracks }) => ({ id, tracks }))).toEqual(before.map(({ id, tracks }) => ({ id, tracks })));
		expect(result.scenes[0].bookmarks.filter(({ id }) => id !== noteOf(after))).toEqual(before[0].bookmarks);
	});

	test("a clip made shorter, with the ones behind it that moved up", () => {
		const before = captions(), after = run(before, [{ op: "set", match: { agentId: "a" }, duration: 1 }, review(0, { end: 1, match: [{ agentId: "a" }] })], true);
		expect(shown(after)).toEqual({ text: ["a 0-1", "b 1-3", "c 3-5"] });
		expect(shown(back(before, after))).toEqual({ text: ["a 0-2", "b 2-4", "c 4-6"] });
		// Without ripple nothing moves up by itself: the draft put that one elsewhere too.
		const gap = timeline({ text: [text("a", 0), text("b", 3)] });
		expect(shown(back(gap, run(gap, [{ op: "set", match: { agentId: "a" }, duration: 1 }, { op: "set", match: { agentId: "b" }, start: 2 }, review(0, { end: 1, match: [{ agentId: "a" }] })])))).toBe("linked");
	});

	const dragged = (scenes: TScene[], to: number) => scenes.map((scene) => ({ ...scene, bookmarks: scene.bookmarks.map((each) => ({ ...each, time: T(to) })) }));
	test("not where its note was dragged to", () => {
		const gap = timeline({ text: [text("a", 0, 10), text("b", 12, 4)] });
		const cut = run(gap, [{ op: "cut", start: 10, end: 12 }, review(10)]);
		expect(shown(back(gap, cut))).toEqual({ text: ["a 0-10", "b 12-16"] });
		expect(shown(back(gap, cut, dragged(cut, 11)))).toBe("changed");
		const end = timeline({ text: [text("a", 0), text("b", 4)] }), gone = run(end, [{ op: "delete", match: { agentId: "b" } }, review(4, { end: 6 })]);
		expect(shown(back(end, gone, gone, { isOnlyEdit: true }))).toEqual({ text: ["a 0-2", "b 4-6"] });
		expect(shown(back(end, gone, dragged(gone, 5), { isOnlyEdit: true }))).toBe("changed");
		// A look does not care where the note is.
		const look = run(end, [{ op: "set", match: { agentId: "a" }, ...RED }, review(0, { match: [{ agentId: "a" }] })]);
		expect(colour(back(end, look, dragged(look, 5)), "a")).toBe("#ffffff");
	});

	test("not in a copy of its scene, nor half of a clip that someone split since", () => {
		const before = captions(), after = run(before, [{ op: "set", match: { agentId: "b" }, ...RED }, { op: "add", track: { name: "B-roll", type: "text" }, element: { type: "text", agent_id: "new", name: "new", start: 0, duration: 4, text: "new" } }, review(0, { end: 1, match: [{ agentId: "new" }] }), review(2, { match: [{ agentId: "b" }] })]);
		const copy = { ...after[0], id: "copy", isMain: false };
		expect(shown(back(before, after, [...after, copy], { sceneId: "copy" }))).toBe("unknown");
		const split = (name: string) => after.map((scene) => ({ ...scene, tracks: { ...scene.tracks, overlay: scene.tracks.overlay.map((lane) => ({ ...lane, elements: (lane.elements as TimelineElement[]).flatMap((element) => {
			const half = element.duration / 2;
			return element.name === name ? [{ ...element, duration: half }, { ...element, id: "right", startTime: element.startTime + half, trimStart: half, duration: half }] : [element];
		}) })) } }) as TScene);
		expect([back(before, after), back(before, after, after, { at: 1 })].every((result) => "scenes" in result)).toBe(true);
		expect([back(before, after, split("new")), back(before, after, split("b"), { at: 1 })]).toEqual([{ waits: "changed" }, { waits: "changed" }]);
		expect("scenes" in back(before, after, split("c"), { at: 1 })).toBe(true);
	});
});
