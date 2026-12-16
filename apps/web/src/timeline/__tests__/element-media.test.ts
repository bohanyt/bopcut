import { expect, test } from "bun:test";
import { drawnLutIds, elementLutIds, elementMediaIds, withElementMedia } from "@/timeline/element-media";

const clip = {
	type: "video", mediaId: "talk", params: { opacity: 1 },
	effects: [
		{ id: "a", type: "lut", params: { mediaId: "look", strength: 60 }, enabled: true },
		{ id: "b", type: "blur", params: { intensity: 5 }, enabled: true },
		{ id: "c", type: "lut", params: { mediaId: "night", strength: 100 }, enabled: false },
		{ id: "d", type: "lut", params: { mediaId: "", strength: 100 }, enabled: true },
	],
};
const layer = { type: "effect", effectType: "lut", params: { mediaId: "look", strength: 100 } };

test("a clip uses its own file and the LUTs of its effects; one not chosen yet is none", () => {
	expect(elementMediaIds(clip)).toEqual(["talk", "look", "night"]);
	expect(elementLutIds(clip)).toEqual(["look", "night"]);
	expect(elementMediaIds(layer)).toEqual(["look"]);
	expect(elementMediaIds({ type: "text", params: {} })).toEqual([]);
	expect(elementMediaIds({ type: "compound", effects: [{ params: { mediaId: "look" } }] })).toEqual(["look"]);
});

test("only the LUTs of effects that are on color the picture", () => {
	expect(drawnLutIds(clip)).toEqual(["look"]);
	expect(drawnLutIds(layer)).toEqual(["look"]);
});

test("files get other ids everywhere the element names them, and nothing else changes", () => {
	const copied = withElementMedia(clip, new Map([["talk", "talk-2"], ["look", "look-2"]]));
	expect(elementMediaIds(copied)).toEqual(["talk-2", "look-2", "night"]);
	expect(copied.effects[0]).toEqual({ id: "a", type: "lut", params: { mediaId: "look-2", strength: 60 }, enabled: true });
	expect(copied.effects[1]).toEqual(clip.effects[1]);
	expect(clip.effects[0].params.mediaId).toBe("look");
	expect(withElementMedia(layer, new Map([["look", "look-2"]]))).toEqual({ ...layer, params: { mediaId: "look-2", strength: 100 } });
	expect(withElementMedia(clip, new Map([["other", "x"]]))).toBe(clip);
});
