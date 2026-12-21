import { expect, test } from "bun:test";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { scene, text, video } from "@/timeline/__tests__/compound-fixtures";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";
import { insertOnMain, withMainClips } from "./main-insert";

const s = (seconds: number) => mediaTime({ ticks: seconds * TICKS_PER_SECOND });
const tracks = (clips: TimelineElement[], overlay: SceneTracks["overlay"] = []): SceneTracks =>
	scene("main", { overlay, main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: clips }, audio: [] } as never).tracks;
/** Main's clips in order, as name@start. */
const order = (main: TimelineElement[] | undefined) => main && [...main].sort((a, b) => a.startTime - b.startTime).map(({ id, startTime }) => `${id}@${startTime / TICKS_PER_SECOND}`);
const abc = () => tracks([video("A", 0, 5), video("B", 5, 8), video("C", 13, 7)]);

test("a clip let go on the first half of another goes in before it, on its second half after it", () => {
	expect(order(insertOnMain({ tracks: abc(), moving: ["C"], pointer: s(6) })?.main)).toEqual(["A@0", "C@5", "B@12"]);
	expect(insertOnMain({ tracks: abc(), moving: ["C"], pointer: s(6) })?.cut).toBe(s(5));
	expect(order(insertOnMain({ tracks: abc(), moving: ["A"], pointer: s(10) })?.main)).toEqual(["B@0", "A@8", "C@13"]);
	expect(order(insertOnMain({ tracks: abc(), moving: ["A"], pointer: s(30) })?.main)).toEqual(["B@0", "C@8", "A@15"]);
	expect(order(insertOnMain({ tracks: abc(), moving: ["B"], pointer: s(1) })?.main)).toEqual(["B@0", "A@8", "C@13"]);
});

test("let go where it is, nothing changes", () => {
	expect(insertOnMain({ tracks: abc(), moving: ["B"], pointer: s(7) })).toBeNull();
	expect(insertOnMain({ tracks: abc(), moving: ["A"], pointer: s(2) })).toBeNull();
});

test("several clips go in together, in their order, and close up", () => {
	const four = tracks([video("A", 0, 2), video("B", 2, 2), video("C", 4, 2), video("D", 6, 2)]);
	expect(order(insertOnMain({ tracks: four, moving: ["A", "C"], pointer: s(7.5) })?.main)).toEqual(["B@0", "D@2", "A@4", "C@6"]);
});

test("a gap that was there stays; the one the clip left closes", () => {
	const gappy = tracks([video("A", 0, 2), video("B", 3, 2), video("C", 5, 2)]);
	expect(order(insertOnMain({ tracks: gappy, moving: ["C"], pointer: s(0.5) })?.main)).toEqual(["C@0", "A@2", "B@5"]);
});

test("a locked clip that would have to make room keeps the drag as it was", () => {
	const locked = tracks([video("A", 0, 5), { ...video("B", 5, 8), locked: true } as TimelineElement, video("C", 13, 7)]);
	expect(insertOnMain({ tracks: locked, moving: ["C"], pointer: s(6) })).toBeNull();
	expect(order(insertOnMain({ tracks: locked, moving: ["A"], pointer: s(30) })?.main)).toBeUndefined();
	expect(insertOnMain({ tracks: { ...abc(), main: { ...abc().main, locked: true } }, moving: ["C"], pointer: s(6) })).toBeNull();
});

test("captions go with the clip they belong to", () => {
	const caption = { ...text("cap", 13.5, 2), captionOf: "C" } as TimelineElement;
	const before = tracks([video("A", 0, 5), video("B", 5, 8), video("C", 13, 7)], [{ id: "t-cap", name: "Captions", type: "text", hidden: false, elements: [caption] }] as never);
	const plan = insertOnMain({ tracks: before, moving: ["C"], pointer: s(1) })!;
	const after = withMainClips({ tracks: before, main: plan.main });
	expect(order(after.main.elements)).toEqual(["C@0", "A@7", "B@12"]);
	expect(after.overlay[0].elements[0].startTime).toBe(s(0.5));
});
