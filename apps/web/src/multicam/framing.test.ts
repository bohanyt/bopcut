import { describe, expect, test } from "bun:test";
import type { TScene, VideoElement } from "@/timeline";
import { multicam } from "./__tests__/multicam-fixtures";
import { anglesCanFill, sizedAngles, sizedByPerson } from "./framing";

const VERTICAL = { width: 1080, height: 1920 };
const SIZES: Record<string, { width: number; height: number }> = {
	"media-cam-1": { width: 1920, height: 1080 },
	"media-cam-2": { width: 1440, height: 1080 },
};
const sizeOf = (mediaId: string) => SIZES[mediaId];
const inFrame = { canvas: VERTICAL, sizeOf };

const contentOf = (change: (clip: VideoElement, index: number) => void = () => {}): TScene => {
	const scene = structuredClone(multicam().scenes.find((each) => each.multicam)!);
	scene.tracks.overlay.forEach((track, index) => change(track.elements[0] as VideoElement, index));
	return scene;
};

const scales = (scene: TScene) =>
	scene.tracks.overlay.map(({ elements }) =>
		["transform.scaleX", "transform.scaleY"].map((key) => Number(((elements[0].params[key] as number) ?? 1).toFixed(3))),
	);

describe("the size of every angle", () => {
	test("covers a vertical frame with horizontal cameras, each by its own shape, and goes back", () => {
		const scene = contentOf();
		const filled = sizedAngles(scene, { ...inFrame, fill: true });
		expect(scales(filled)).toEqual([[3.16, 3.16], [2.37, 2.37]]);
		expect(filled.tracks.audio).toBe(scene.tracks.audio);
		expect(scales(sizedAngles(filled, { ...inFrame, fill: false }))).toEqual([[1, 1], [1, 1]]);
		// Nothing to change gives the same scene, so there is no empty Undo step.
		expect(sizedAngles(filled, { ...inFrame, fill: true })).toBe(filled);
		expect(sizedAngles(scene, { ...inFrame, fill: false })).toBe(scene);
	});

	test("keeps mirroring and place, and leaves locked clips, animated sizes and unknown pictures alone", () => {
		const moved = sizedAngles(
			contentOf((clip) => Object.assign(clip.params, { "transform.scaleX": -1, "transform.scaleY": 1, "transform.positionX": 40 })),
			{ ...inFrame, fill: true },
		);
		expect(scales(moved)).toEqual([[-3.16, 3.16], [-2.37, 2.37]]);
		expect(moved.tracks.overlay[0].elements[0].params["transform.positionX"]).toBe(40);

		const alone = contentOf((clip, index) => {
			if (index === 0) clip.locked = true;
			else clip.animations = { "transform.scaleX": { keys: [{ id: "k", time: 0, value: 2, segmentToNext: "linear", tangentMode: "auto" }] } } as never;
		});
		expect(sizedAngles(alone, { ...inFrame, fill: true })).toBe(alone);

		const known = (id: string) => (id === "media-cam-2" ? undefined : sizeOf(id));
		expect(scales(sizedAngles(contentOf(), { canvas: VERTICAL, sizeOf: known, fill: true }))).toEqual([[3.16, 3.16], [1, 1]]);
	});

	test("is offered only when a camera has another shape than the frame", () => {
		const scene = contentOf();
		expect(anglesCanFill(scene, inFrame)).toBe(true);
		expect(anglesCanFill(scene, { canvas: { width: 1280, height: 720 }, sizeOf: () => ({ width: 1920, height: 1080 }) })).toBe(false);
		expect(anglesCanFill(scene, { canvas: null, sizeOf })).toBe(false);
	});

	test("chosen by the person is marked as theirs on clips of an agent", () => {
		const after = sizedByPerson(contentOf(), { ...inFrame, fill: true });
		expect((after.tracks.overlay[0].elements[0] as VideoElement).humanFields).toEqual([
			"params.transform.scaleX",
			"params.transform.scaleY",
		]);
	});
});
