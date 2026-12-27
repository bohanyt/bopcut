import { expect, test } from "bun:test";
import { extractMediaFilesFromClipboard, getMediaTypeFromFile, isBuildingPlace, isModelCube, placeTitle } from "./media-utils";

test("only an SVG kept for a 3D model is the cube of older versions", () => {
	const svg = "data:image/svg+xml,%3Csvg/%3E";
	expect([
		{ name: "a.glb", thumbnailUrl: svg }, { name: "a.glb", thumbnailUrl: "data:image/jpeg;base64,AA==" }, { name: "a.glb" },
		{ name: "a.svg", thumbnailUrl: svg }, { name: "a.lottie", thumbnailUrl: svg },
	].map(isModelCube)).toEqual([true, false, false, false, false]);
});

test("a place is a building by the ending of its file, with or without an area", () => {
	expect(["house.schem", "sets/Old House.nbt inside-2", "house.schem v2.schem front"].map((place) => [isBuildingPlace(place), placeTitle(place)])).toEqual([
		[true, "house"], [true, "Old House inside-2"], [true, "house.schem v2 front"],
	]);
	expect(["my.nbt builds/street", "street", "house.glb"].map(isBuildingPlace)).toEqual([false, false, false]);
});

test.each([
	["clip.MKV", "", "video"],
	["clip.ts", "application/octet-stream", "video"],
	["clip.m2ts", "", "video"],
	["clip.m4v", "application/octet-stream", "video"],
	["clip.mov", "", "video"],
	["song.flac", "", "audio"],
	["photo.webp", "application/octet-stream", "image"],
	["clip.gif", "video/mp4", "video"],
	["confetti.json", "application/json", "image"],
	["confetti.lottie", "", "image"],
	["Confetti.LOTTIE", "application/zip", "image"],
	["robot.glb", "model/gltf-binary", "image"],
	["film.cube", "", "lut"],
	["Film.CUBE", "application/octet-stream", "lut"],
	["clip.mkv", "text/plain", null],
	["clip.avi", "application/octet-stream", null],
	["unsupported.exe", "", null],
] as const)("classifies %s with MIME %s", (name, type, mediaType) => {
	expect(getMediaTypeFromFile({ file: new File([], name, { type }) })).toBe(mediaType);
});

test("clipboard reaches import with extension-only media but skips unrelated files", () => {
	const video = new File([], "clip.mkv");
	const audio = new File([], "song.flac", { type: "application/octet-stream" });
	const text = new File([], "note.txt", { type: "text/plain" });
	const items = [video, audio, text].map((file) => ({ kind: "file", type: file.type, getAsFile: () => file }));
	expect(extractMediaFilesFromClipboard({ clipboardData: { items } as unknown as DataTransfer })).toEqual([video, audio]);
});
