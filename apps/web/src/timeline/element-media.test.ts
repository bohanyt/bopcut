import { expect, test } from "bun:test";
import { drawnLutIds, elementLutIds, elementMediaIds, elementPictureId, withElementMedia } from "./element-media";

const light = { type: "graphic", definitionId: "light3d", params: { lightKind: "surroundings", lightRoom: "photo", mediaId: "photo-1" }, effects: [{ type: "lut", params: { mediaId: "lut-1" } }] };
const layer = { type: "effect", effectType: "lut", params: { mediaId: "lut-2" } };
const clip = { type: "video", mediaId: "video-1", params: {}, effects: [{ type: "lut", enabled: false, params: { mediaId: "lut-3" } }] };

test("the photo a light is lit by is a file its clip uses, and no LUT", () => {
	expect(elementPictureId(light)).toBe("photo-1");
	expect(elementMediaIds(light)).toEqual(["photo-1", "lut-1"]);
	expect(elementLutIds(light)).toEqual(["lut-1"]);
	expect(drawnLutIds(light)).toEqual(["lut-1"]);
	expect(elementMediaIds({ type: "graphic", definitionId: "light3d", params: { mediaId: "" } })).toEqual([]);
});

test("an adjustment layer's own file is its LUT, and a clip's file comes first", () => {
	expect([elementPictureId(layer), elementLutIds(layer), elementMediaIds(layer)]).toEqual([null, ["lut-2"], ["lut-2"]]);
	expect(elementMediaIds(clip)).toEqual(["video-1", "lut-3"]);
	expect(drawnLutIds(clip)).toEqual([]);
});

test("a light pasted into another project names the photo as it is there", () => {
	const pasted = withElementMedia(light, new Map([["photo-1", "photo-9"], ["lut-1", "lut-9"]]));
	expect([pasted.params.mediaId, pasted.effects[0].params.mediaId]).toEqual(["photo-9", "lut-9"]);
	expect(withElementMedia(light, new Map([["other", "x"]]))).toBe(light);
});
