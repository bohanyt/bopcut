"use client";

import { createContext, use, useContext, useMemo, useState, type ReactNode } from "react";
import { EDITOR_STYLE_COOKIE, type EditorStyle } from "@/editor/editor-style";
import { LOCALE_COOKIE, type Locale } from "./locale";
import { createTranslator, hasDictionary, loadDictionary } from "./translate";

// A page in Indonesian starts loading its texts as soon as this code runs, before React renders.
if (typeof document !== "undefined" && document.documentElement.lang === "id") void loadDictionary("id").catch(() => {});

const LocaleContext = createContext({
	locale: "en" as Locale,
	t: createTranslator("en"),
	setLocale: (_locale: Locale) => {},
	/** The editor style: kept with the language, as it also chooses the names of tools. */
	style: "bopcut" as EditorStyle,
	setStyle: (_style: EditorStyle) => {},
});

/** A year, in a cookie the server reads too, so the first render already has the choice. */
function rememberInCookie(name: string, value: string) {
	const secure = window.location.protocol === "https:" ? "; Secure" : "";
	document.cookie = `${name}=${value}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}

export function LocaleProvider({
	initialLocale,
	initialStyle = "bopcut",
	children,
}: {
	initialLocale: Locale;
	initialStyle?: EditorStyle;
	children: ReactNode;
}) {
	const [locale, setCurrentLocale] = useState(initialLocale);
	const [style, setCurrentStyle] = useState(initialStyle);
	// The page renders (and hydrates) in its language once that language's texts are loaded.
	if (!hasDictionary(locale)) use(loadDictionary(locale));
	const value = useMemo(() => ({
		locale,
		t: createTranslator(locale, style),
		setLocale(nextLocale: Locale) {
			// Switched once the texts are loaded, so nothing shows in a half-loaded language.
			void loadDictionary(nextLocale).then(() => {
				rememberInCookie(LOCALE_COOKIE, nextLocale);
				document.documentElement.lang = nextLocale;
				setCurrentLocale(nextLocale);
			}, (error: unknown) => console.warn("The language's texts could not be loaded:", error));
		},
		style,
		setStyle(nextStyle: EditorStyle) {
			rememberInCookie(EDITOR_STYLE_COOKIE, nextStyle);
			document.documentElement.dataset.editorStyle = nextStyle;
			setCurrentStyle(nextStyle);
		},
	}), [locale, style]);

	return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useI18n() {
	return useContext(LocaleContext);
}
