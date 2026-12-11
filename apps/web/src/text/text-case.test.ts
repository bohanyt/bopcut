import { expect, test } from "bun:test";
import { getBuiltInElementParams } from "@/params/registry";
import { buildTextElement } from "@/timeline/element-utils";
import type { TextElement } from "@/timeline";
import { buildTextLayoutParamsFromElement, shownTextContent } from "./measure-element";
import { pickTextStyle, TEXT_STYLE_KEYS } from "./style";
import { validateTextPreset } from "./presets";
import { TICKS_PER_SECOND } from "@/wasm";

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

test("the canvas field reads the typed letters, not the case CSS shows them in", async () => {
	const { typedFieldText } = await import("@/preview/components/text-edit-overlay");
	// Like a browser: innerText follows text-transform (happy-dom does not, so the field fakes it).
	const field = { style: { textTransform: "uppercase" } } as { style: { textTransform: string }; innerText: string };
	Object.defineProperty(field, "innerText", {
		get: () => (field.style.textTransform === "uppercase" ? "GAS KUYX" : "gas kuyx"),
	});
	expect(typedFieldText(field as unknown as HTMLElement)).toBe("gas kuyx");
	expect(field.style.textTransform).toBe("uppercase");
	field.style.textTransform = "";
	expect(typedFieldText(field as unknown as HTMLElement)).toBe("gas kuyx");
});

test("the case does not depend on the machine's language, and caption words keep their order and timing", async () => {
	expect(shownTextContent({ content: "Ini istri", textCase: "upper" })).toBe("INI ISTRI");
	expect(shownTextContent({ content: "straße", textCase: "upper" })).toBe("STRASSE");
	const { measureTextElement } = await import("./measure-element");
	const { makeCaption } = await import("./caption");
	const ctx = {
		font: "", textBaseline: "alphabetic", textAlign: "left", letterSpacing: "0px", save() {}, restore() {},
		measureText: (text: string) => ({ width: text.length * 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: text.length * 10 }),
	} as unknown as CanvasRenderingContext2D;
	const content = "gas kuy straße";
	const words = content.split(" ").map((text, i) => ({ text, start: i, end: i + 0.9 }));
	const element = {
		...textWith({ content, textCase: "upper", fontSize: 15, "caption.maxWidth": 2000 }),
		caption: makeCaption(content, 3, words),
		duration: 3 * TICKS_PER_SECOND,
	} as TextElement;
	const measured = measureTextElement({ element, canvasHeight: 1080, localTime: 2.2 * TICKS_PER_SECOND, ctx });
	expect(measured.wordRuns?.map((run) => run.text)).toEqual(["GAS", "KUY", "STRASSE"]);
	expect(measured.activeWord).toBe(2);
});
