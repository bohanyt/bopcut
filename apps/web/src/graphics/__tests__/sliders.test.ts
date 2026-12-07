import { expect, test } from "bun:test";
import { registerDefaultGraphics } from "../definitions";
import { graphicsRegistry } from "../registry";

test("every shape setting with a fixed range has a slider, so nothing needs typing", () => {
	registerDefaultGraphics();
	const typedOnly = graphicsRegistry.getAll().flatMap((definition) =>
		definition.params
			.filter((param) => param.type === "number" && param.max !== undefined && !param.slider)
			.map((param) => `${definition.id}.${param.key}`),
	);
	expect(typedOnly).toEqual([]);
});
