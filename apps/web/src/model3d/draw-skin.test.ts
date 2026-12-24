import { expect, test } from "bun:test";
import { drawSkin, HAIR_STYLES, lookProblems } from "./draw-skin";
import { findFace, hasSlimArms, readSkin } from "./skin-face";

test("a drawn skin has a face where eyelids and a mouth fit, with every hair style", () => {
	for (const hairStyle of HAIR_STYLES) for (const skin of ["pale", "dark"]) {
		const picture = readSkin(drawSkin({ hairStyle, skin, glasses: true }))!;
		expect([picture.width, picture.height]).toEqual([64, 64]);
		expect(findFace(picture).eyes).toMatchObject({ row: 4, rows: 1, left: 1, right: 5, columns: 2 });
		expect(hasSlimArms(picture)).toBe(false);
	}
});

test("the same look draws the same skin, and the words change it", () => {
	const plain = drawSkin({ shirt: "red" });
	expect(drawSkin({ shirt: "red" })).toEqual(plain);
	expect(drawSkin({ shirt: "red", pattern: "stripes" })).not.toEqual(plain);
	const { rgba } = readSkin(drawSkin({ shirt: "#00ff00", sleeves: "long" }))!;
	const [r, g, b] = rgba.subarray((25 * 64 + 45) * 4);
	expect(g > 200 && r < 20 && b < 20).toBe(true);
});

test("a plain one is a single color with eyes, and still takes a cap", () => {
	const { rgba, ...size } = readSkin(drawSkin({ plain: "#c0c0c0" }))!, spots = [[8, 0], [10, 10], [24, 24], [24, 31], [46, 30], [6, 30]].map(([x, y]) => rgba[(y * 64 + x) * 4]);
	expect(Math.max(...spots) - Math.min(...spots)).toBeLessThan(16);
	expect(findFace({ rgba, ...size })).toMatchObject({ eyes: { row: 4, rows: 1, left: 2, right: 5, columns: 1 } });
	expect(drawSkin({ plain: "#c0c0c0", hairStyle: "cap" })).not.toEqual(drawSkin({ plain: "#c0c0c0" }));
	expect(lookProblems({ plain: "gray" })).toEqual([]);
	expect(lookProblems({ plain: "greyish" })).toEqual([expect.stringContaining("look.plain is a color")]);
});

test("each thing wrong with a look is named, with what to pick", () => {
	expect(lookProblems({ hairStyle: "long", shirt: "#aabbcc", beard: true, skin: "tan" })).toEqual([]);
	expect(lookProblems("tall")).toEqual([expect.stringContaining("look is an object of skin, eyes")]);
	expect(lookProblems({ hairstyle: "long", shirt: "reed", beard: "yes", pattern: "dot" })).toEqual([
		expect.stringContaining("no hairstyle (did you mean hairStyle?)"), expect.stringContaining("(did you mean red?)"), "look.beard is true or false", expect.stringContaining("plain, stripes, dots (did you mean dots?)"),
	]);
});
