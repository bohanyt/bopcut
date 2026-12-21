import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { LocaleProvider, useI18n } from "@/i18n/provider";
import { coverOnMain, EDITOR_STYLE_NAMES, EDITOR_STYLES, resolveEditorStyle, splitsOnPlayhead, tabsOnTop } from "./editor-style";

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

test("CapCut and Filmora have named tabs on top; Filmora splits on the playhead and CapCut has its cover on Main", () => {
	expect(EDITOR_STYLES.filter(tabsOnTop)).toEqual(["filmora", "capcut"]);
	expect(EDITOR_STYLES.filter(splitsOnPlayhead)).toEqual(["filmora"]);
	expect(EDITOR_STYLES.filter(coverOnMain)).toEqual(["capcut"]);
});
