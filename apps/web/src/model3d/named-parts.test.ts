import { expect, test } from "bun:test";
import { emptyGeometry, GlbWriter } from "./glb-writer";
import { partNamed, partsOf } from "./named-parts";

test("the named parts of a file with the space each takes, whatever they hang on", () => {
	const file = new GlbWriter(), geometry = emptyGeometry();
	for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) { geometry.pos.push(x, y, z); geometry.normal.push(0, 0, 1); geometry.uv.push(0, 0); }
	geometry.idx.push(0, 1, 2, 5, 6, 7);
	const parts = partsOf(file.finish({ asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [
		{ name: "Machine", children: [1, 2, 4] }, { mesh: 0, scale: [1, 2, 1], translation: [0, 1, 0] },
		// A group with a turned key in it.
		{ name: "Keypad", translation: [0, 1, 0.5], scale: [0.5, 0.5, 0.5], children: [3] }, { name: "Key", mesh: 0, translation: [0.4, 0, 0], rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2], scale: [0.4, 0.2, 0.1] },
		{ name: "Empty" },
	], meshes: [{ primitives: [file.primitive(geometry, 0)] }], materials: [{}] } as never));
	expect([...parts.keys()].sort()).toEqual(["Key", "Keypad", "Machine"]);
	const { from, to } = parts.get("Key")!;
	[0.15, 0.9, 0.475].forEach((value, i) => expect(from[i]).toBeCloseTo(value));
	[0.25, 1.1, 0.525].forEach((value, i) => expect(to[i]).toBeCloseTo(value));
	expect(parts.get("Keypad")).toEqual(parts.get("Key")!);
	expect(parts.get("Machine")!.to[2]).toBeCloseTo(0.525);
});

test("a part is known however it is written, and not when several could be meant", () => {
	const names = ["Slot_ATM", "Key1_ATM", "Key10_ATM", "Screen"];
	expect(["Slot_ATM", "slot", "slot atm", "key1_atm", "screen", "key", "door", ""].map((asked) => partNamed(names, asked))).toEqual(["Slot_ATM", "Slot_ATM", "Slot_ATM", "Key1_ATM", "Screen", undefined, undefined, undefined]);
});
