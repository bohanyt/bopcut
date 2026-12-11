import { resolveEditorStyle } from "@/editor/editor-style";
import type { Locale } from "./locale";
import { createTranslator } from "./translate";

const translators = new Map<string, ReturnType<typeof createTranslator>>();

/**
 * Translate notifications emitted outside React using the current page language and editor style
 * (the page keeps both on its root element).
 */
export function getBrowserTranslator() {
	const root = typeof document !== "undefined" ? document.documentElement : undefined;
	const locale: Locale = root?.lang === "id" ? "id" : "en";
	const style = resolveEditorStyle(root?.dataset?.editorStyle);
	const key = `${locale} ${style}`;
	let translator = translators.get(key);
	if (!translator) {
		translator = createTranslator(locale, style);
		translators.set(key, translator);
	}
	return translator;
}
