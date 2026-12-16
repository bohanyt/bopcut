import { expect, test } from "bun:test";
import { validateTextPreset } from "@/text/presets";
import type { CreateTextElement } from "@/timeline";
import { buildTextElement } from "@/timeline/element-utils";
import { ZERO_MEDIA_TIME } from "@/wasm";
import { currentLook, lookStyle, new3dText, sideColorFor, START_TURN, TEXT_3D_LOOKS, turnedOn, withLook } from "./looks";
import { TEXT_3D } from "./params";

const text = (params: CreateTextElement["params"] = {}) => buildTextElement({ raw: { params: { content: "Judul", ...params } }, startTime: ZERO_MEDIA_TIME }) as CreateTextElement;

test("a flat text gets a look and a turn the first time it is turned on, and what it had every time after", () => {
	const first = turnedOn(text({ color: "#ff2200" }));
	expect(first.params).toMatchObject({ [TEXT_3D]: true, color: "#ff2200", "text3d.depth": 30, "text3d.sideColor": sideColorFor("#ff2200"), ...START_TURN });
	expect(currentLook(first.params)).toBe("clean");
	const again: CreateTextElement = turnedOn({ ...first, params: { ...first.params, [TEXT_3D]: false, rotationY: 0, "text3d.depth": 80 } });
	expect(again.params).toEqual({ ...first.params, rotationY: 0, "text3d.depth": 80 });
	// A turn that is only in its keyframes is its own too.
	const keyed = { ...text(), animations: { rotationY: { keys: [] } } } as unknown as CreateTextElement;
	expect(turnedOn(keyed).params.rotationY).toBeUndefined();
});

test("a look leaves nothing of another behind, keeps the turn and the words, and gives the text its own color back", () => {
	let clip = turnedOn(text({ color: "#33aaff" }));
	clip = { ...clip, params: { ...clip.params, rotationY: 12, cameraOrbit: 30 } };
	for (const { id } of TEXT_3D_LOOKS) {
		clip = withLook(clip, id);
		expect(currentLook(clip.params)).toBe(id);
		expect(clip.params).toMatchObject({ content: "Judul", rotationY: 12, cameraOrbit: 30 });
		expect(validateTextPreset({ name: id, style: lookStyle(id, "#33aaff") }).style).toEqual(lookStyle(id, "#33aaff"));
	}
	expect(clip.params).toMatchObject({ modelShading: "toon", "text3d.metal": 0, color: "#ffffff" });
	expect(withLook(text({ color: "#33aaff" }), "toon").params.color).toBe("#33aaff");
	expect(withLook(withLook(text({ color: "#33aaff" }), "gold"), "clean", "#33aaff").params).toMatchObject({ color: "#33aaff", "text3d.sideColor": sideColorFor("#33aaff") });
	expect(currentLook({ ...clip.params, "text3d.depth": 41 })).toBeNull();
});

test("the sides are a darker shade of the front, gray for white and lighter for black", () => {
	const light = (color: string) => [1, 3, 5].reduce((sum, i) => sum + Number.parseInt(color.slice(i, i + 2), 16), 0);
	expect(sideColorFor("#ffffff")).toBe("#8f96a8");
	expect(sideColorFor("linear-gradient(red, blue)")).toBe("#8f96a8");
	for (const color of ["#ff2200", "#33aaff", "#ffd24a"]) expect(light(sideColorFor(color))).toBeLessThan(light(color));
	expect(light(sideColorFor("#000000"))).toBeGreaterThan(60);
	expect(sideColorFor("#ff220080")).toHaveLength(7);
});

test("new 3D text takes the default style, also one that is in 3D already; without one it is bold", () => {
	expect(new3dText(text(), null).params).toMatchObject({ fontWeight: "bold", [TEXT_3D]: true, ...START_TURN });
	expect(new3dText(text(), { name: "A", style: { fontFamily: "Anton", color: "#ff2200" } }).params).toMatchObject({ fontFamily: "Anton", fontWeight: "normal", "text3d.sideColor": sideColorFor("#ff2200") });
	const own = new3dText(text(), { name: "B", style: { [TEXT_3D]: true, "text3d.depth": 70, rotationY: 5 } }).params;
	expect(own).toMatchObject({ "text3d.depth": 70, rotationY: 5 });
	expect(own.rotationX).toBeUndefined();
});
