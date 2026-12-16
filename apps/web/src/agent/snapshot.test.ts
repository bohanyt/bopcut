import { expect, test } from "bun:test";
import type { SceneTracks, TScene, TimelineElement, VideoElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";
import { buildSceneSnapshot } from "./snapshot";

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const clip = (id: string, start: number, extra: Record<string, unknown> = {}) =>
	({ id, type: "video", name: id, mediaId: "m", startTime: T(start), duration: T(2), trimStart: T(1), trimEnd: T(0), params: {}, ...extra }) as unknown as TimelineElement;

function rootScene(elements: TimelineElement[]): TScene {
	const main: SceneTracks["main"] = { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: elements as VideoElement[] };
	return { id: "main", name: "main", isMain: true, tracks: { overlay: [], main, audio: [] }, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0) };
}

test("a snapshot shows a clip's speed and masks, and nothing for a clip at normal speed without masks", () => {
	const window = { centerX: 0.1, centerY: -0.2, width: 0.5, height: 0.4, rotation: 0, scale: 1, feather: 0, inverted: false, strokeColor: "#ffffff", strokeWidth: 0, strokeAlign: "center" };
	const view = buildSceneSnapshot({
		rootSceneId: "main", mediaName: new Map([["m", "stream.mp4"]]),
		scenes: [rootScene([
			clip("fast", 0, { retime: { rate: 1.5 }, masks: [{ id: "k1", type: "rectangle", params: window }] }),
			clip("slow", 2, { retime: { rate: 0.5, maintainPitch: true } }),
			clip("plain", 4, { retime: { rate: 1 }, masks: [] }),
		])],
	});
	const [fast, slow, plain] = view.tracks[0].elements;
	expect(fast).toMatchObject({ id: "fast", speed: 1.5, masks: [{ type: "rectangle", params: window }] });
	expect(fast).not.toHaveProperty("maintainPitch");
	// Its id names it in the keyframes and the masks of a `set`.
	expect(fast.masks?.[0].id).toBe("k1");
	expect(slow).toMatchObject({ id: "slow", speed: 0.5, maintainPitch: true });
	expect(slow).not.toHaveProperty("masks");
	for (const key of ["speed", "maintainPitch", "masks"]) expect(plain).not.toHaveProperty(key);
});

test("a snapshot shows a speed ramp as the points a draft writes", () => {
	const points = [{ time: T(1.5), rate: 1 }, { time: T(2), rate: 3, easing: "hold" }];
	const view = buildSceneSnapshot({
		rootSceneId: "main", mediaName: new Map([["m", "stream.mp4"]]),
		scenes: [rootScene([clip("ramp", 0, { retime: { rate: 1, maintainPitch: true, muteRamp: true, points } })])],
	});
	expect(view.tracks[0].elements[0]).toMatchObject({
		speed: [{ at: 1.5, rate: 1 }, { at: 2, rate: 3, easing: "hold" }], maintainPitch: true, muteRamp: true,
	});
});

test("a snapshot says whether each video clip plays its own sound", () => {
	const view = buildSceneSnapshot({
		rootSceneId: "main", mediaName: new Map([["m", "stream.mp4"]]),
		scenes: [rootScene([
			clip("default", 0),
			clip("on", 2, { isSourceAudioEnabled: true }),
			clip("separated", 4, { isSourceAudioEnabled: false }),
		])],
	});
	expect(view.tracks[0].elements.map((element) => [element.id, element.sourceAudio])).toEqual([
		["default", true], ["on", true], ["separated", false],
	]);
});
