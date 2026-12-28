import { describe, expect, test } from "bun:test";
import { checkSetMedia } from "./picture-prep";

const { buildAgentElement } = await import("./elements");

describe("the picture a light or the ground of a 3D scene works with", () => {
	const photo = { id: "photo-1", type: "image" as const, width: 2048, height: 1024 };
	const base = { trackId: "t", canvas: { width: 1920, height: 1080 }, keyframes: [] as never[], attachments: [], rules: [], motions: [] };
	const light = { agent_id: "sky", name: "Sky", start: 0, duration: 4, asset: { path: "street.hdr", type: "image" as const, name: "street" }, graphic: { definitionId: "light3d", params: { lightKind: "surroundings", lightRoom: "photo", lightTurn: 40 } } };

	test("comes as the element's own file, and is named in its settings", () => {
		const made = buildAgentElement({ ...base, e: light, media: photo });
		expect(made).toMatchObject({ type: "graphic", definitionId: "light3d", params: { lightKind: "surroundings", lightRoom: "photo", lightTurn: 40, mediaId: "photo-1" } });
		const ground = buildAgentElement({ ...base, e: { ...light, agent_id: "street", graphic: { definitionId: "ground3d", params: { groundShow: "color", groundWet: 0.8 } } }, media: photo });
		expect(ground.params).toMatchObject({ groundWet: 0.8, mediaId: "photo-1" });
		// Without a file it names none.
		expect(buildAgentElement({ ...base, e: { ...light, asset: undefined } }).params.mediaId).toBe("");
	});

	test("a graphic that takes no file, or a file that is no picture, says what does", () => {
		expect(() => buildAgentElement({ ...base, e: { ...light, graphic: { definitionId: "rectangle" } }, media: photo })).toThrow("sky: a rectangle graphic takes no file; only light3d (a 360° photo to light with) and ground3d (a picture of where it is wet) do");
		expect(() => buildAgentElement({ ...base, e: light, media: { ...photo, type: "video" as const } })).toThrow("sky: the file of a light3d is a picture (.hdr, .jpg or .png), not video media");
	});

	test("a set gives a light a picture of the project, and nothing else one", () => {
		const types: Record<string, string> = { "photo-1": "image", "clip-1": "video", "look-1": "lut" };
		const check = (mediaId: unknown, type: string, takesPicture: boolean) => () => checkSetMedia({ params: { mediaId }, element: { type, agentId: "sky", name: "Sky" }, takesPicture, typeOf: (id) => types[id] });
		for (const fine of [check("photo-1", "graphic", true), check("", "graphic", true), check(undefined, "graphic", true), check("look-1", "effect", false), check("clip-1", "video", false)]) expect(fine).not.toThrow();
		expect(check("clip-1", "graphic", true)).toThrow("set: mediaId clip-1 is video media; sky takes a picture of the project (a 360° photo as .hdr, .jpg or .png for a light, a picture of where it is wet for the ground)");
		expect(check("gone", "graphic", true)).toThrow("set: mediaId gone is not in the project; sky takes a picture of the project");
		expect(check("photo-1", "effect", false)).toThrow("set: mediaId photo-1 is a picture, and sky takes none in its settings: only a light or the ground of a 3D scene does (an adjustment layer takes a LUT)");
		expect(check("photo-1", "graphic", false)).toThrow("takes none in its settings");
	});
});
