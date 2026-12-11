"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { EDITOR_STYLE_COOKIE, type EditorStyle } from "@/editor/editor-style";
import { LOCALE_COOKIE, type Locale } from "./locale";
import { createTranslator } from "./translate";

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
	const value = useMemo(() => ({
		locale,
		t: createTranslator(locale, style),
		setLocale(nextLocale: Locale) {
			rememberInCookie(LOCALE_COOKIE, nextLocale);
			document.documentElement.lang = nextLocale;
			setCurrentLocale(nextLocale);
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
