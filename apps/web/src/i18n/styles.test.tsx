import { afterEach, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { getNextCompoundName } from "@/timeline/compound";
import { scene } from "@/timeline/__tests__/compound-fixtures";
import { getBrowserTranslator } from "./browser";
import { en } from "./en";
import { id } from "./id";
import { LocaleProvider, useI18n } from "./provider";
import { STYLE_PHRASES, STYLE_TERMS, withStylePhrases } from "./styles";
import { createTranslator, placeholderPattern, type MessageKey } from "./translate";

const placeholders = (text: string) => [...text.matchAll(placeholderPattern)].map((match) => match[1]).sort();
const bopcut = { en, id };

test("every style's name is for a key bopcut has, keeps its placeholders, and changes bopcut's text", () => {
	for (const [style, locales] of Object.entries(STYLE_TERMS)) {
		const changed = new Set<string>();
		for (const [locale, terms] of Object.entries(locales) as ["en" | "id", Record<string, string>][]) {
			for (const [key, text] of Object.entries(terms)) {
				const where = `${style} ${locale} ${key}`;
				expect(key in en && key in id, where).toBe(true);
				expect(text.trim().length, where).toBeGreaterThan(0);
				expect(placeholders(text), where).toEqual(placeholders(en[key as MessageKey]));
				if (text !== bopcut[locale][key as MessageKey]) changed.add(key);
			}
		}
		// A name the same as bopcut's in one language still changes the other (Filmora's "Split").
		const keys = new Set(Object.values(locales).flatMap((terms) => Object.keys(terms)));
		expect([...keys].filter((key) => !changed.has(key)), style).toEqual([]);
	}
});

test("a style's word replaces bopcut's whole words, plurals too, in the same case", () => {
	const premiere = STYLE_PHRASES.premiere.en;
	expect(withStylePhrases("Compound clips and a compound clip", premiere)).toBe("Nested sequences and a nested sequence");
	expect(withStylePhrases("BOOKMARK", premiere)).toBe("MARKER");
	// Other words that start the same stay.
	expect(withStylePhrases("Bookmarked, compound clipboard", premiere)).toBe("Bookmarked, compound clipboard");
	expect(withStylePhrases("penandaan, klip gabungannya", STYLE_PHRASES.premiere.id)).toBe("penandaan, klip gabungannya");
	// A placeholder keeps its name, and a longer phrase wins over the word inside it.
	expect(withStylePhrases("In {scene}, open that scene's compound scene", premiere)).toBe("In {scene}, open that sequence's nested sequence");
	// A 3D scene is no scene of the timeline.
	expect(withStylePhrases("Open 3D scene in this scene; 3D scenes", premiere)).toBe("Open 3D scene in this sequence; 3D scenes");
	expect(withStylePhrases("Buka adegan 3D di adegan ini", STYLE_PHRASES.premiere.id)).toBe("Buka adegan 3D di sequence ini");
	expect(withStylePhrases("Scene klip gabungan, scene, adegan", STYLE_PHRASES["after-effects"].id)).toBe("Pre-comp, composition, composition");
});

test("a style's words reach every other text, after its names, keeping the placeholders", () => {
	const premiere = createTranslator("en", "premiere");
	expect(premiere("timeline.compoundNotFound")).toBe("Nested sequence not found");
	expect(premiere("timeline.compoundCycle", { id: "s1" })).toBe("Nested sequence cycle: sequence s1 would contain itself (directly or through nested sequences).");
	// A name put in a placeholder stays as the person wrote it.
	expect(premiere("agentToast.appliedSummaryInScene", { count: 2, scene: "Bookmark scene" }))
		.toBe("2 changes applied in Bookmark scene · open that sequence to see them · Ctrl+Z to undo");
	expect(createTranslator("en", "after-effects")("timeline.mainSceneName")).toBe("Main composition");
	expect(createTranslator("id", "premiere")("timeline.compoundSceneIdNotFound", { id: "s1" })).toBe("Nested sequence tidak ditemukan: s1");
	expect(createTranslator("id", "premiere")("captions.importTargetChanged")).toBe("Anda membuka sequence atau proyek lain. Subtitle tidak diimpor.");
	expect(createTranslator("en", "filmora")("timeline.sceneNotFound")).toBe(en["timeline.sceneNotFound"]);
	expect(premiere("notes.none")).toBe("No open notes. Add one with the marker button or on the picture.");
	expect(premiere("timeline.createCompound")).toBe("Nest");
	expect(createTranslator("id", "premiere")("bookmark.delete")).toBe("Hapus marker");
	expect(createTranslator("en", "after-effects")("preview.compound")).toBe("Editing inside a pre-comp");
	expect(createTranslator("id", "filmora")("timeline.compoundNotFound")).toBe("Compound clip tidak ditemukan");
	expect(createTranslator("en", "capcut")("bookmark.delete")).toBe("Delete marker");
	expect(createTranslator("id", "capcut")("bookmark.delete")).toBe("Hapus penanda");
	expect(premiere("timeline.compoundSceneIdNotFound", { id: "s1" })).toBe("Nested sequence not found: s1");

	const gone: Record<string, Record<"en" | "id", RegExp | null>> = {
		premiere: { en: /compound (clip|scene)|bookmark|nested nested|scene/i, id: /klip gabungan|penanda|scene|adegan|sequence nested/i },
		"after-effects": { en: /compound (clip|scene)|bookmark|scene/i, id: /klip gabungan|penanda|scene|adegan|composition pre-comp/i },
		resolve: { en: /bookmark/i, id: /klip gabungan|penanda/i },
		filmora: { en: /bookmark/i, id: /klip gabungan|penanda/i },
		capcut: { en: /bookmark/i, id: null },
	};
	for (const [style, locales] of Object.entries(STYLE_PHRASES)) {
		for (const [locale, phrases] of Object.entries(locales) as ["en" | "id", typeof locales.en][]) {
			for (const [key, text] of Object.entries(bopcut[locale])) {
				const result = withStylePhrases(text, phrases);
				const where = `${style} ${locale} ${key}`;
				expect(placeholders(result), where).toEqual(placeholders(text));
				expect(gone[style], `${style} needs its words listed here`).toBeDefined();
				const word = gone[style][locale];
				if (word) expect(result.replace(placeholderPattern, "").replace(/3D scenes?|adegan 3D/gi, ""), where).not.toMatch(word);
			}
		}
	}
	for (const locale of ["en", "id"] as const) {
		const plain = createTranslator(locale);
		for (const [key, text] of Object.entries(bopcut[locale])) {
			if (placeholders(text).length === 0) expect(plain(key as never)).toBe(text);
		}
	}
});

test("a style's names replace bopcut's, in each language; other text stays bopcut's", () => {
	expect(createTranslator("en", "premiere")("timeline.createCompound")).toBe("Nest");
	expect(createTranslator("id", "premiere")("timeline.createCompound")).toBe("Nest");
	expect(createTranslator("en", "after-effects")("properties.compound")).toBe("Pre-comp");
	expect(createTranslator("en", "filmora")("timeline.freezeFrame")).toBe("Add Freeze Frame");
	expect(createTranslator("en", "capcut")("timeline.splitLeft")).toBe("Delete left");
	expect(createTranslator("id", "capcut")("timeline.splitLeft")).toBe("Hapus kiri");
	expect(createTranslator("id", "capcut")("shortcuts.action.undo")).toBe("Urungkan");
	expect(createTranslator("id", "bopcut")("shortcuts.action.undo")).toBe("Undo");
	expect(createTranslator("id", "capcut")("projects.all")).toBe(id["projects.all"]);
	expect(createTranslator("en", "premiere")("timeline.deleteElements", { count: 3 })).toBe("Delete 3 elements");
	expect(createTranslator("en", "premiere")("timeline.scenes")).toBe("Sequences");
	expect(createTranslator("en", "premiere")("mixes.deleteTitle", { name: "Short" })).toBe("Delete the sequence “Short”?");
	// The split mask is not the timeline's Split tool: it keeps its name in every style.
	expect(createTranslator("en", "premiere")("shapes.split")).toBe("Split");
	expect(createTranslator("id", "after-effects")("shapes.split")).toBe("Bagi");
});

test("the first render uses the request's style for names", () => {
	function Label() {
		const { t } = useI18n();
		return <span>{t("timeline.createCompound")}</span>;
	}
	expect(renderToStaticMarkup(<LocaleProvider initialLocale="en" initialStyle="after-effects"><Label /></LocaleProvider>))
		.toBe("<span>Pre-compose</span>");
	expect(renderToStaticMarkup(<LocaleProvider initialLocale="id"><Label /></LocaleProvider>))
		.toBe("<span>Buat klip gabungan</span>");
});

const original = Object.getOwnPropertyDescriptor(globalThis, "document");
afterEach(() => {
	if (original) Object.defineProperty(globalThis, "document", original);
	else Reflect.deleteProperty(globalThis, "document");
});
const page = (lang: string, editorStyle?: string) =>
	Object.defineProperty(globalThis, "document", { configurable: true, value: { documentElement: { lang, dataset: { editorStyle } } } });

test("notifications outside React use the page's language and style", () => {
	page("id", "capcut");
	expect(getBrowserTranslator()("timeline.freezeFrame")).toBe("Beku");
	page("en", "premiere");
	expect(getBrowserTranslator()("properties.compound")).toBe("Nested Sequence");
	page("en", "not-a-style");
	expect(getBrowserTranslator()("properties.compound")).toBe("Compound clip");
});

test("a new compound clip is numbered after those named in any style", () => {
	page("en", "capcut");
	const scenes = [scene("main", { overlay: [], main: { id: "m", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, audio: [] })];
	const compound = (name: string) => scene(name, scenes[0].tracks, { name, kind: "compound" });
	expect(getNextCompoundName({ scenes: [...scenes, compound("Nested Sequence 4"), compound("Pre-comp 2")] })).toBe("Compound clip 5");
	page("en", "after-effects");
	expect(getNextCompoundName({ scenes: [...scenes, compound("Klip gabungan 7")] })).toBe("Pre-comp 8");
});
