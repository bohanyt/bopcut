import { cache } from "react";
import { cookies, headers } from "next/headers";
import { EDITOR_STYLE_COOKIE, resolveEditorStyle } from "@/editor/editor-style";
import { LOCALE_COOKIE, resolveLocale } from "./locale";
import { id } from "./id";
import { addDictionary, createTranslator } from "./translate";

// The server renders in either language; only the browser loads them one at a time.
addDictionary("id", id);

export const getServerI18n = cache(async () => {
	const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
	const locale = resolveLocale(cookieStore.get(LOCALE_COOKIE)?.value, requestHeaders.get("accept-language"));
	const style = resolveEditorStyle(cookieStore.get(EDITOR_STYLE_COOKIE)?.value);
	return { locale, style, t: createTranslator(locale, style) };
});
