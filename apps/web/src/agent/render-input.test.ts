import { expect, test } from "bun:test";
import { areaError, parseFrameInput } from "./render-input";

test("a frame request may name a Mix with times, elements or a note", () => {
	expect(parseFrameInput({ times: [1.5], sceneId: "short" })).toEqual({ times: [1.5], sceneId: "short", allowMissing: false });
	expect(parseFrameInput({ elements: ["hook"], sceneId: "short" })).toEqual({ elements: ["hook"], sceneId: "short", allowMissing: false });
	expect(parseFrameInput({ noteId: "n1", sceneId: "short" })).toEqual({ noteId: "n1", sceneId: "short", allowMissing: false });
	for (const sceneId of ["", " ", 3, "x".repeat(129)]) {
		expect(() => parseFrameInput({ times: [0], sceneId })).toThrow("Pass a scene ID to --scene-id (list them with mixes).");
	}
	expect(() => parseFrameInput({ sceneId: "short" })).toThrow("Use one of --times, --element, or --note.");
});

test("a part of the picture is asked for as shares of it, with times or clips", () => {
	expect(parseFrameInput({ times: [1.5], area: [0.25, 0.4, 0.5, 0.3] })).toEqual({ times: [1.5], area: [0.25, 0.4, 0.5, 0.3], allowMissing: false });
	expect([areaError(undefined), areaError([0, 0, 1, 1]), areaError([0.7, 0, 0.3, 1])]).toEqual([null, null, null]);
	for (const area of [[0, 0, 1], [0.6, 0, 0.5, 1], [0, 0, 0, 1], [-0.1, 0, 1, 1], ["0", 0, 1, 1], [Number.NaN, 0, 1, 1], "all"]) expect(() => parseFrameInput({ times: [0], area })).toThrow("area is [x, y, width, height]");
	expect(() => parseFrameInput({ noteId: "n1", area: [0, 0, 1, 1] })).toThrow("Use area with times or elements");
	expect(() => parseFrameInput({ times: [0], angles: true, area: [0, 0, 1, 1] })).toThrow("Use area with times or elements");
});
