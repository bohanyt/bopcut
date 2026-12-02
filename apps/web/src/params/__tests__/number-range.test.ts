import { describe, expect, test } from "bun:test";
import { coerceParamValue, type ParamDefinition } from "@/params";
import { getBuiltInElementParams } from "@/params/registry";

const param = (key: string): ParamDefinition => {
	const found = getBuiltInElementParams({ type: "video" }).find((entry) => entry.key === key);
	if (!found) throw new Error(`no param ${key}`);
	return found;
};

describe("a number setting's range", () => {
	test("a scale can be negative (mirrored) but never zero: a value nearer zero moves out on its own side", () => {
		const scaleX = param("transform.scaleX");
		expect([-1, -0.5, 2, 0.25].map((value) => coerceParamValue({ param: scaleX, value }))).toEqual([-1, -0.5, 2, 0.25]);
		expect([0, 0.004, -0.004, -0.001, -0].map((value) => coerceParamValue({ param: scaleX, value }))).toEqual([0.01, 0.01, -0.01, -0.01, -0.01]);
		expect(coerceParamValue({ param: param("transform.scaleY"), value: -1 })).toBe(-1);
	});

	test("other settings keep their floor", () => {
		expect(coerceParamValue({ param: param("opacity"), value: -1 })).toBe(0);
		expect(coerceParamValue({ param: param("opacity"), value: 0 })).toBe(0);
	});
});
