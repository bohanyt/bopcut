import { expect, test } from "bun:test";
import { masksRegistry, registerDefaultMasks } from "@/masks";

test("every mask's size, scale, rotation and feather have a slider, so nothing needs typing", () => {
	registerDefaultMasks();
	const fullRows = new Set(["fontSize", "scale", "rotation", "feather"]);
	const shown = masksRegistry.getAll().flatMap((definition) =>
		definition.params
			.filter((param) => param.type === "number" && fullRows.has(param.key))
			.map((param) => ({ key: `${definition.type}.${param.key}`, slider: param.type === "number" && param.slider !== undefined })),
	);
	expect(shown.length).toBeGreaterThan(10);
	expect(shown.filter((param) => !param.slider).map((param) => param.key)).toEqual([]);
});
