import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { LocaleProvider, useI18n } from "@/i18n/provider";
import {
	clipNameBar, clipsAsBars, clipShowsLength, coverOnMain, EDITOR_STYLE_NAMES, EDITOR_STYLES, hasPanelTitle, pageEditorStyle,
	resolveEditorStyle, scrubsUnderPreview, splitsOnPlayhead, tabsOnTop, timeBesideRuler, trackNumber,
} from "./editor-style";

test("a missing or unknown cookie gives bopcut's own style", () => {
	expect(resolveEditorStyle(undefined)).toBe("bopcut");
	expect(resolveEditorStyle("final-cut")).toBe("bopcut");
	expect(resolveEditorStyle("premiere")).toBe("premiere");
});

test("bopcut's own style comes first, and every style has its product's name", () => {
	expect(EDITOR_STYLES[0]).toBe("bopcut");
	expect(EDITOR_STYLES.map((style) => EDITOR_STYLE_NAMES[style])).toEqual(["bopcut", "Premiere Pro", "After Effects", "DaVinci Resolve", "Filmora", "CapCut"]);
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

test("every style but bopcut has named tabs on top; Filmora splits on the playhead and CapCut has its cover on Main", () => {
	expect(EDITOR_STYLES.filter(tabsOnTop)).toEqual(["premiere", "after-effects", "resolve", "filmora", "capcut"]);
	expect(EDITOR_STYLES.filter(splitsOnPlayhead)).toEqual(["filmora"]);
	expect(EDITOR_STYLES.filter(coverOnMain)).toEqual(["capcut"]);
});

test("tracks are numbered as in Adobe's apps: V and A counted away from Main, or layers from the top", () => {
	// Two tracks over Main (index 2), two of sound under it.
	const numbers = (style: "premiere" | "after-effects" | "resolve" | "capcut") => [0, 1, 2, 3, 4].map((index) => trackNumber(style, { index, main: 2 }));
	expect(numbers("premiere")).toEqual(["V3", "V2", "V1", "A1", "A2"]);
	expect(numbers("resolve")).toEqual(numbers("premiere"));
	expect(numbers("after-effects")).toEqual(["1", "2", "3", "4", "5"]);
	expect(numbers("capcut")).toEqual([null, null, null, null, null]);
});

test("bopcut's own style has no panel titles, no bar under the preview and no other clips", () => {
	expect(EDITOR_STYLES.filter((style) => hasPanelTitle(style, "preview"))).toEqual(["premiere", "after-effects", "resolve", "filmora", "capcut"]);
	expect(EDITOR_STYLES.filter((style) => hasPanelTitle(style, "timeline"))).toEqual(["premiere", "after-effects", "resolve"]);
	expect(EDITOR_STYLES.filter(scrubsUnderPreview)).toEqual(["premiere", "resolve", "filmora"]);
	expect(EDITOR_STYLES.filter(clipShowsLength)).toEqual(["capcut"]);
	expect(EDITOR_STYLES.map(clipNameBar)).toEqual([null, "top", null, "bottom", "top", "top"]);
	expect(EDITOR_STYLES.filter(timeBesideRuler)).toEqual(["premiere", "after-effects", "resolve"]);
	expect(EDITOR_STYLES.filter(clipsAsBars)).toEqual(["after-effects"]);
});

test("code outside React reads the style from the page, and bopcut's where there is no page", () => {
	const had = Object.getOwnPropertyDescriptor(globalThis, "document");
	try {
		Reflect.deleteProperty(globalThis, "document");
		expect(pageEditorStyle()).toBe("bopcut");
		Object.defineProperty(globalThis, "document", { configurable: true, value: { documentElement: { dataset: { editorStyle: "filmora" } } } });
		expect(pageEditorStyle()).toBe("filmora");
	} finally {
		if (had) Object.defineProperty(globalThis, "document", had);
		else Reflect.deleteProperty(globalThis, "document");
	}
});

const lookFile = (name: string) => Bun.file(new URL(`../app/looks/${name}.css`, import.meta.url)).text().then((css) => css.replace(/\r\n/g, "\n"));

test("a style's look touches only that style's editor, and not on a phone", async () => {
	for (const style of ["shared", "adobe", ...EDITOR_STYLES.slice(1)]) {
		const css = (await lookFile(style)).replace(/\/\*[\s\S]*?\*\//g, "");
		// The rules at the top of the file: only the query that leaves phones out (PHONE_LAYOUT_QUERY, negated).
		const top = css.split("\n").filter((line) => /^[^\s}]/.test(line));
		expect([...new Set(top)]).toEqual(["@media (min-width: 768px) and (not ((pointer: coarse) and (max-height: 499px))) {"]);
		// Inside it: only the page of a style, with the editor open (some of it for a mouse alone).
		const rules = css.split("\n").filter((line, index, lines) => /^ {2}[^\s}@]/.test(line) || lines[index - 1] === "  @media (pointer: fine) {").map((line) => line.replace(/^ {4}/, "  "));
		expect(rules.length).toBeGreaterThan(0);
		for (const rule of rules) {
			expect(rule).toMatch(/^ {2}html(\.dark)?(:is\()?\[data-editor-style="/);
			expect(rule).toContain(":has(.editor-chrome)");
			expect(rule).not.toContain('"bopcut"');
		}
	}
});

test("every style's look is loaded, and sets the clips' colours", async () => {
	const index = await Bun.file(new URL("../app/editor-looks.css", import.meta.url)).text();
	for (const style of EDITOR_STYLES.slice(1)) {
		expect(index).toContain(`@import "./looks/${style}.css";`);
		const css = await lookFile(style);
		for (const type of ["video", "text", "audio", "graphic", "effect"]) expect(css).toContain(`--clip-${type}:`);
	}
	expect(await Bun.file(new URL("../app/layout.tsx", import.meta.url)).text()).toContain('import "./editor-looks.css";');
});
