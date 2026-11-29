import { describe, expect, mock, test } from "bun:test";
import type { TimelineElement, TScene } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { evidenceImage, planEvidence } = await import("./evidence");
const { computeAgentDraft } = await import("./draft");

const canvas = { width: 1920, height: 1080 };
// A 1600 × 900 screenshot fits the 1920 × 1080 canvas at 1.2×.
const media = { width: 1600, height: 900 };
const op = (extra: Record<string, unknown> = {}) => ({
	op: "evidence" as const, agent_id: "rilis", name: "Rilis", image: "shots/rilis.png", start: 10, duration: 6,
	boxes: [{ x: 0.5, y: 0.1, w: 0.25, h: 0.05, at: 1 }, { x: 0.1, y: 0.6, w: 0.4, h: 0.1, at: 3.5 }], ...extra,
});
const at = (keyframes: { path: string; time: number; value: number | string }[], path: string) =>
	keyframes.filter((key) => key.path === path).map(({ time, value }) => [time, value]);

describe("the evidence op", () => {
	test("zooms to each box in turn, holding until the box's moment and arriving after the move", () => {
		const { keyframes } = planEvidence({ op: op(), media, canvas });
		// Box 1 (480 × 54 shown at fit) fills 70% of the width at zoom 2.8; box 2 (768 × 108) at 1.75.
		expect(at(keyframes, "scale")).toEqual([[0, 1], [1, 1], [1.6, 2.8], [3.5, 2.8], [4.1, 1.75]]);
		// Box 1's centre (0.625, 0.125 of the image) moves to the canvas centre across, but only as far down
		// as the zoomed image still covers the top (972 px, not 1134): no empty edge shows.
		expect(at(keyframes, "transform.positionX")).toEqual([[0, 0], [1, 0], [1.6, -672], [3.5, -672], [4.1, 672]]);
		expect(at(keyframes, "transform.positionY")).toEqual([[0, 0], [1, 0], [1.6, 972], [3.5, 972], [4.1, -283.5]]);
	});

	test("each box gets a highlighter as tall as the box, drawn across it once the zoom arrives, until the next box", () => {
		const { highlights } = planEvidence({ op: op(), media, canvas });
		expect(highlights.map(({ element }) => [element.agent_id, element.start, element.duration])).toEqual([["rilis-mark-1", 11.6, 1.9], ["rilis-mark-2", 14.1, 1.9]]);
		const first = highlights[0].element;
		expect(highlights[0].track).toEqual({ name: "Highlights", type: "graphic" });
		expect(first.graphic).toEqual({ definitionId: "rectangle", params: { fill: "#ffe14d", strokeWidth: 0, cornerRadius: 0 } });
		// At zoom 2.8 the box is 1344 × 151.2 px, where the pan left it (162 px above the centre).
		expect(first.size).toEqual([1344, 151.2]);
		expect(first.params).toMatchObject({ "transform.positionX": 0, "transform.positionY": -162, opacity: 0.5, blendMode: "multiply" });
		expect(highlights[1].element.params).toMatchObject({ "transform.positionX": 0, "transform.positionY": 0 });
		// It widens from 1% (scale 1 is 1080 px wide) as its centre moves right, so its left edge stays at -672.
		expect(at(first.keyframes!, "transform.scaleX")).toEqual([[0, 0.0124], [0.35, 1.2444]]);
		expect(at(first.keyframes!, "transform.positionX")).toEqual([[0, -665.28], [0.35, 0]]);
		for (const time of [0, 0.1, 0.35]) {
			const f = time / 0.35;
			const position = -665.28 + f * 665.28, width = 1080 * (0.0124 + f * (1.2444 - 0.0124));
			expect(position - width / 2).toBeCloseTo(-672, 0);
		}
	});

	test("without zoom the boxes are highlighted where they are; hold ends a highlight early", () => {
		const { keyframes, highlights } = planEvidence({ op: op({ style: { zoom: false }, boxes: [{ x: 0.5, y: 0.1, w: 0.25, h: 0.05, at: 1, hold: 1.5 }] }), media, canvas });
		expect(keyframes).toEqual([]);
		const element = highlights[0].element;
		expect([element.start, element.duration]).toEqual([11, 1.5]);
		// 0.625 and 0.125 of 1920 × 1080 shown: 240 px right of and 405 px above the centre.
		expect(element.params).toMatchObject({ "transform.positionX": 240, "transform.positionY": -405 });
		expect(element.size).toEqual([480, 54]);
	});

	test("bad boxes and an image of unknown size are refused", () => {
		expect(() => planEvidence({ op: op({ boxes: [] }), media, canvas })).toThrow("1 to 24 boxes");
		expect(() => planEvidence({ op: op({ boxes: [{ x: 0.9, y: 0, w: 0.2, h: 0.1, at: 0 }] }), media, canvas })).toThrow("box 1");
		expect(() => planEvidence({ op: op({ boxes: [{ x: 0, y: 0, w: 0.2, h: 0.1, at: 6 }] }), media, canvas })).toThrow("within the duration");
		expect(() => planEvidence({ op: op(), media: {}, canvas })).toThrow("size is known");
		expect(() => evidenceImage({ op: "evidence", start: 0, duration: 1, boxes: [] } as never)).toThrow("image");
	});

	test("as a draft: one image clip with its zoom, and the highlighters on their own track", () => {
		const scene = { id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
			tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, overlay: [], audio: [] } } as unknown as TScene;
		const evidence = op();
		const image = evidenceImage(evidence);
		const out = computeAgentDraft({
			scenes: [scene], rootSceneId: "main", ops: [evidence] as never, canvas, fps: { numerator: 30, denominator: 1 }, ripple: false,
			mediaFor: (element) => (element === image ? { id: "m-rilis", type: "image", ...media } : undefined),
		});
		expect(out.results[0]).toMatchObject({ ok: true, agentId: "rilis", track: "Evidence" });
		expect((out.results[0] as { highlights: unknown[] }).highlights.length).toBe(2);
		const tracks = out.scenes[0].tracks;
		const all = [tracks.main, ...tracks.overlay].flatMap((track) => track.elements.map((element) => [track.name, element.type, element.name]));
		expect(all).toContainEqual(["Evidence", "image", "Rilis"]);
		expect(all.filter(([name, type]) => name === "Highlights" && type === "graphic").length).toBe(2);
		const placed = [tracks.main, ...tracks.overlay].flatMap((track): TimelineElement[] => track.elements).find((element) => element.name === "Rilis")!;
		expect(placed.startTime / TICKS_PER_SECOND).toBe(10);
		expect(Object.keys(placed.animations ?? {})).toEqual(expect.arrayContaining(["transform.scaleX", "transform.positionX", "transform.positionY"]));
	});
});
