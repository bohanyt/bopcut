import { expect, test } from "bun:test";
import { parseFrameInput } from "./render-input";

test("a frame request may name a Mix with times, elements or a note", () => {
	expect(parseFrameInput({ times: [1.5], sceneId: "short" })).toEqual({ times: [1.5], sceneId: "short", allowMissing: false });
	expect(parseFrameInput({ elements: ["hook"], sceneId: "short" })).toEqual({ elements: ["hook"], sceneId: "short", allowMissing: false });
	expect(parseFrameInput({ noteId: "n1", sceneId: "short" })).toEqual({ noteId: "n1", sceneId: "short", allowMissing: false });
	for (const sceneId of ["", " ", 3, "x".repeat(129)]) {
		expect(() => parseFrameInput({ times: [0], sceneId })).toThrow("Pass a scene ID to --scene-id (list them with mixes).");
	}
	expect(() => parseFrameInput({ sceneId: "short" })).toThrow("Use one of --times, --element, or --note.");
});
