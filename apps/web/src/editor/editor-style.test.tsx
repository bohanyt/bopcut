import { expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { LocaleProvider, useI18n } from "@/i18n/provider";
import { chooseEditorStyle, EDITOR_STYLE_NAMES, EDITOR_STYLES, resolveEditorStyle } from "./editor-style";

test("a missing or unknown cookie gives bopcut's own style", () => {
	expect(resolveEditorStyle(undefined)).toBe("bopcut");
	expect(resolveEditorStyle("final-cut")).toBe("bopcut");
	expect(resolveEditorStyle("premiere")).toBe("premiere");
});

test("bopcut's own style comes first, and every style has its product's name", () => {
	expect(EDITOR_STYLES[0]).toBe("bopcut");
	expect(EDITOR_STYLES.map((style) => EDITOR_STYLE_NAMES[style])).toEqual(["bopcut", "Premiere Pro", "After Effects", "Filmora", "CapCut"]);
});

test("the first render uses the style from the request", () => {
	function StyleName() {
		const { style } = useI18n();
		return <span>{EDITOR_STYLE_NAMES[style]}</span>;
	}
	const page = (initialStyle?: "capcut") =>
		renderToStaticMarkup(<LocaleProvider initialLocale="en" initialStyle={initialStyle}><StyleName /></LocaleProvider>);
	expect(page("capcut")).toBe("<span>CapCut</span>");
	expect(page()).toBe("<span>bopcut</span>");
});

test("choosing a style moves the panels first, then remembers the style; the style in use does nothing", () => {
	const calls: string[] = [];
	const setStyle = mock((style: string) => calls.push(`style ${style}`));
	const switchStyleLayout = mock(({ from, to }: { from: string; to: string }) => calls.push(`panels ${from}>${to}`));
	expect(chooseEditorStyle({ from: "bopcut", to: "after-effects", setStyle, switchStyleLayout })).toBe(true);
	expect(calls).toEqual(["panels bopcut>after-effects", "style after-effects"]);
	expect(chooseEditorStyle({ from: "filmora", to: "filmora", setStyle, switchStyleLayout })).toBe(false);
	expect(calls).toHaveLength(2);
});
