import { expect, test } from "bun:test";
import { expandedIdsByTrack, getExpandedRows } from "./expanded-layout";

const track = ({ id, clips }: { id: string; clips: string[] }) => ({ id, elements: clips.map((clip) => ({ id: clip })) });

test("an edit keeps each track's set of open keyframe lanes when they did not change, so only changed rows re-render (#1479)", () => {
	const none = expandedIdsByTrack({ tracks: [track({ id: "a", clips: ["a1"] }), track({ id: "b", clips: ["b1"] })], expandedElementIds: new Set(), previous: new Map() });
	// No lane open: every row gets the one shared empty set.
	expect(none.get("a")).toBe(none.get("b")!);
	expect(none.get("a")?.size).toBe(0);

	const open = new Set(["a1"]);
	const first = expandedIdsByTrack({ tracks: [track({ id: "a", clips: ["a1", "a2"] }), track({ id: "b", clips: ["b1"] })], expandedElementIds: open, previous: none });
	expect([...first.get("a")!]).toEqual(["a1"]);
	// A row without an open lane keeps the shared empty set while another row has one.
	expect(first.get("b")).toBe(none.get("b")!);

	// An edit (new tracks, a clip moved or added) that leaves the open lanes as they were: the same sets.
	const edited = expandedIdsByTrack({ tracks: [track({ id: "a", clips: ["a2", "a1", "a3"] }), track({ id: "b", clips: ["b1", "b2"] })], expandedElementIds: open, previous: first });
	expect(edited.get("a")).toBe(first.get("a")!);
	expect(edited.get("b")).toBe(first.get("b")!);

	// Another lane opens on that row: a new set for it only.
	const more = new Set(["a1", "a3"]);
	const opened = expandedIdsByTrack({ tracks: [track({ id: "a", clips: ["a2", "a1", "a3"] }), track({ id: "b", clips: ["b1", "b2"] })], expandedElementIds: more, previous: edited });
	expect(opened.get("a")).not.toBe(edited.get("a")!);
	expect([...opened.get("a")!].sort()).toEqual(["a1", "a3"]);
	expect(opened.get("b")).toBe(edited.get("b")!);

	// One of the two closes again: a new set with the one left.
	const closed = expandedIdsByTrack({ tracks: [track({ id: "a", clips: ["a2", "a1", "a3"] }), track({ id: "b", clips: ["b1", "b2"] })], expandedElementIds: open, previous: opened });
	expect([...closed.get("a")!]).toEqual(["a1"]);

	// Its clip went (deleted): the row has no open lane, though the id is still in the open list.
	const deleted = expandedIdsByTrack({ tracks: [track({ id: "a", clips: ["a2"] }), track({ id: "b", clips: ["b1", "b2"] })], expandedElementIds: more, previous: opened });
	expect(deleted.get("a")).toBe(none.get("a")!);
});

test("the timeline's rows take their open lanes from the hook (#1479)", async () => {
	const source = await Bun.file(new URL("./index.tsx", import.meta.url)).text();
	expect(source).toContain("const expandedByTrack = useExpandedIdsByTrack({ tracks, expandedElementIds });");
	expect(source).toContain("expandedIds={expandedByTrack.get(track.id) ?? EMPTY_IDS}");
});

test("a property that moves by itself has a lane without keyframes, and so has one of no group, such as a text's size", () => {
	const key = { id: "k", time: 0, value: 1, segmentToNext: "linear", tangentMode: "flat" };
	const rows = (animations: object) => getExpandedRows({ animations: animations as never }).map(({ propertyPath }) => propertyPath);
	const sway = { keys: [], rule: { kind: "sway", amount: 2, seconds: 3 } };
	expect(rows({ fontSize: { keys: [key] }, opacity: sway, "shake.intensity": { keys: [key] }, "transform.rotate": { keys: [key] } })).toEqual(["opacity", "transform.rotate", "fontSize", "shake.intensity"]);
	// A loop without a movement to repeat does nothing yet.
	expect(rows({ opacity: { keys: [], rule: { kind: "loop", mode: "repeat" } } })).toEqual([]);
});
