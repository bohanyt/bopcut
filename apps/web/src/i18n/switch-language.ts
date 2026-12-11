import type { Locale } from "./locale";

/**
 * Switches to the language picked in a menu. Also a pick of the language shown: it cancels a switch
 * still loading (the last one asked wins, see createLocaleSwitch). With `refresh`, the server's texts
 * on the page are fetched again, only once the language changed (the cookie then holds it).
 */
export async function switchLanguage(
	value: string,
	{ setLocale, refresh }: { setLocale: (locale: Locale) => Promise<boolean>; refresh?: () => void },
): Promise<void> {
	if (value !== "en" && value !== "id") return;
	if ((await setLocale(value)) && refresh) refresh();
}
