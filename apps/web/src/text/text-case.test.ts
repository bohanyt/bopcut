import { expect, test } from "bun:test";
import { getBuiltInElementParams } from "@/params/registry";
import { buildTextElement } from "@/timeline/element-utils";
import type { TextElement } from "@/timeline";
import { buildTextLayoutParamsFromElement, shownTextContent } from "./measure-element";
import { pickTextStyle, TEXT_STYLE_KEYS } from "./style";
import { validateTextPreset } from "./presets";

const textWith = (params: Record<string, unknown>) => {
	const element = buildTextElement({ raw: { name: "t" }, startTime: 0 as never }) as TextElement;
	return { ...element, params: { ...element.params, ...params } } as TextElement;
};

test("a text shows in the case it asks for, and keeps the text as typed", () => {
	expect(shownTextContent({ content: "gas kuy, Bro", textCase: "upper" })).toBe("GAS KUY, BRO");
	expect(shownTextContent({ content: "GAS Kuy", textCase: "lower" })).toBe("gas kuy");
	expect(shownTextContent({ content: "Gas Kuy", textCase: "none" })).toBe("Gas Kuy");
	expect(shownTextContent({ content: "Gas Kuy", textCase: undefined })).toBe("Gas Kuy");

	const element = textWith({ content: "gas kuy\nbaris dua", textCase: "upper" });
	// What is measured, drawn and exported.
	expect(buildTextLayoutParamsFromElement({ element }).content).toBe("GAS KUY\nBARIS DUA");
	// The field that edits it shows what was typed (CSS shows it in caps there).
	expect(buildTextLayoutParamsFromElement({ element, asTyped: true }).content).toBe("gas kuy\nbaris dua");
	expect(element.params.content).toBe("gas kuy\nbaris dua");
});

test("the case is a text setting, with As typed by default, and a style preset carries it", () => {
	const definition = getBuiltInElementParams({ type: "text" }).find((param) => param.key === "textCase");
	expect(definition).toMatchObject({ type: "select", default: "none" });
	expect(TEXT_STYLE_KEYS).toContain("textCase");
	expect(pickTextStyle({ textCase: "upper", content: "x" } as never)).toMatchObject({ textCase: "upper" });
	expect(validateTextPreset({ name: "Caps", style: { textCase: "upper" } }).style).toMatchObject({ textCase: "upper" });
});
