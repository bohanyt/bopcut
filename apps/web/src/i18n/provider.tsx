"use client";

import { createContext, use, useContext, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { EDITOR_STYLE_COOKIE, type EditorStyle } from "@/editor/editor-style";
import { LOCALE_COOKIE, type Locale } from "./locale";
import { createLocaleSwitch, createTranslator, dictionaryFailed, hasDictionary, loadDictionary } from "./translate";

// A page in Indonesian starts loading its texts as soon as this code runs, before React renders.
if (typeof document !== "undefined" && document.documentElement.lang === "id") void loadDictionary("id");

const LocaleContext = createContext({
	locale: "en" as Locale,
	t: createTranslator("en"),
	/**
	 * Resolves true once the language changed (its texts loaded). False when it did not: the language
	 * shown was asked (which cancels a switch still loading), a later switch won, or the texts failed.
	 */
	setLocale: async (_locale: Locale): Promise<boolean> => false,
	/** The editor style: kept with the language, as it also chooses the names of tools. */
	style: "bopcut" as EditorStyle,
	setStyle: (_style: EditorStyle) => {},
});

/** A year, in a cookie the server reads too, so the first render already has the choice. */
function rememberInCookie(name: string, value: string) {
	const secure = window.location.protocol === "https:" ? "; Secure" : "";
	document.cookie = `${name}=${value}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}

type LocaleProviderProps = { initialLocale: Locale; initialStyle?: EditorStyle; children: ReactNode };

/**
 * The page renders (and hydrates) in its language once that language's texts are loaded. If they cannot be loaded
 * it renders anyway, with those texts in English. This component has no other hooks: once the texts are there it
 * skips `use`, and React goes on where it had stopped, which breaks any hook after it.
 */
export function LocaleProvider(props: LocaleProviderProps) {
	const { initialLocale } = props;
	if (!hasDictionary(initialLocale) && !dictionaryFailed(initialLocale)) use(loadDictionary(initialLocale));
	return <LoadedLocaleProvider {...props} />;
}

/** A switch to another language loads its texts first (createLocaleSwitch). */
function LoadedLocaleProvider({ initialLocale, initialStyle = "bopcut", children }: LocaleProviderProps) {
	const [locale, setCurrentLocale] = useState(initialLocale);
	const [style, setCurrentStyle] = useState(initialStyle);
	const [switchLocale] = useState(() =>
		createLocaleSwitch((nextLocale) => {
			rememberInCookie(LOCALE_COOKIE, nextLocale);
			document.documentElement.lang = nextLocale;
			setCurrentLocale(nextLocale);
		}),
	);
	const value = useMemo(() => {
		const t = createTranslator(locale, style);
		return {
			locale,
			t,
			async setLocale(nextLocale: Locale) {
				const result = await switchLocale(nextLocale);
				if (result === "failed") {
					toast.error(t("language.loadFailed", { language: t(nextLocale === "en" ? "language.en" : "language.id") }));
				}
				return result === "switched" && nextLocale !== locale;
			},
			style,
			setStyle(nextStyle: EditorStyle) {
				rememberInCookie(EDITOR_STYLE_COOKIE, nextStyle);
				document.documentElement.dataset.editorStyle = nextStyle;
				setCurrentStyle(nextStyle);
			},
		};
	}, [locale, style, switchLocale]);

	return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useI18n() {
	return useContext(LocaleContext);
}
