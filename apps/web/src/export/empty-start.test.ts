import { expect, mock, test } from "bun:test";
import { audio, fixture, scene, t, text, video } from "@/timeline/__tests__/compound-fixtures";
import type { SceneTracks } from "@/timeline";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
const { emptyStart } = await import("./empty-start");

const fps = { numerator: 30, denominator: 1 };
const main = (elements: ReturnType<typeof video>[], hidden = false): SceneTracks["main"] => ({ id: "m", name: "Main", type: "video", muted: false, hidden, elements });
const read = (tracks: Partial<SceneTracks>, rate = fps) => {
	const root = scene("main", { overlay: [], main: main([]), audio: [], ...tracks });
	return emptyStart({ scene: root, scenes: [root], assets: [{ id: "media-song", type: "audio" }], fps: rate });
};
const sound = (start: number, muted = false): SceneTracks["audio"] => [{ id: "a", name: "Audio", type: "audio", muted, elements: [audio("song", start, 9)] }];
const words = (start: number, hidden = false): SceneTracks["overlay"] => [{ id: "o", name: "Text", type: "text", hidden, elements: [text("title", start, 1)] }];

test("the start is empty up to the first picture on any track, on the frame that shows it", () => {
	expect(read({ main: main([video("b", 3, 3)]) })).toEqual({ end: t(3), heard: false });
	expect(read({ main: main([video("b", 3, 3)]), overlay: words(1) })).toEqual({ end: t(1), heard: false });
	expect(read({ main: main([video("b", 3, 3)]), overlay: words(1, true) })?.end).toBe(t(3));
	// Between two frames: the later one is the first that shows it.
	expect(read({ main: main([video("b", 1.01, 3)]) })?.end).toBe(t(31 / 30));
	expect(read({ main: main([video("b", 0, 3)]) })).toBeNull();
	expect(read({ audio: sound(0) })).toBeNull();
	expect(emptyStart({ scene: fixture()[0], scenes: fixture(), assets: [], fps })).toBeNull();
});

test("a sound that plays in it is heard; one that is muted or comes later is not", () => {
	const later = main([video("b", 3, 3)]);
	expect(read({ main: later, audio: sound(1) })?.heard).toBe(true);
	expect(read({ main: later, audio: sound(1, true) })?.heard).toBe(false);
	expect(read({ main: later, audio: sound(3) })?.heard).toBe(false);
});
