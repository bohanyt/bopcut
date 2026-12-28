import { expect, test } from "bun:test";
import { scenePictureOf } from "./scene-picture";

test("what an .hdr is kept as is known by its file's name, whatever the media is called", () => {
	const kept = new File([new Uint8Array(1)], "street.hdr.png", { type: "image/png" }), plain = new File([new Uint8Array(1)], "street.png", { type: "image/png" });
	expect(scenePictureOf({ id: "m1", file: kept }).bright).toBe(true);
	expect(scenePictureOf({ id: "m2", file: plain }).bright).toBe(false);
	// The same file is the same picture, so it is read once.
	expect(scenePictureOf({ id: "m1", file: kept })).toBe(scenePictureOf({ id: "m1", file: kept }));
	expect(JSON.stringify({ photo: scenePictureOf({ id: "m1", file: kept }) })).toBe('{"photo":"m1"}');
});
