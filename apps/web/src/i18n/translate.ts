import type { EditorStyle } from "@/editor/editor-style";
import { en } from "./en";
import { id } from "./id";
import type { Locale } from "./locale";
import { STYLE_PHRASES, STYLE_TERMS, withStylePhrases } from "./styles";

const dictionaries = { en, id };

export type MessageKey = keyof typeof en;

type Placeholder<Text extends string> =
	Text extends `${string}{${infer Name}}${infer Rest}` ? Name | Placeholder<Rest> : never;

export type StaticMessageKey = {
	[Key in MessageKey]: Placeholder<(typeof en)[Key]> extends never ? Key : never;
}[MessageKey];

export const placeholderPattern = /\{([^{}]+)\}/g;

/** Text in the language, with the editor style's names for tools where it has its own. */
export function createTranslator(locale: Locale, style: EditorStyle = "bopcut") {
	const terms = style === "bopcut" ? undefined : STYLE_TERMS[style][locale];
	const phrases = style === "bopcut" ? [] : STYLE_PHRASES[style][locale];
	// Each text is rewritten once, the first time it is shown.
	const phrased = new Map<MessageKey, string>();
	const textOf = (key: MessageKey): string => {
		const text = dictionaries[locale][key];
		if (phrases.length === 0) return text;
		let result = phrased.get(key);
		if (result === undefined) {
			result = withStylePhrases(text, phrases);
			phrased.set(key, result);
		}
		return result;
	};
	return <Key extends MessageKey>(
		key: Key,
		...args: Placeholder<(typeof en)[Key]> extends never
			? []
			: [values: Record<Placeholder<(typeof en)[Key]>, string | number>]
	): string => {
		const [values]: [Record<string, string | number>?] = args;
		const message = terms?.[key] ?? textOf(key);
		return values
			? message.replace(placeholderPattern, (match, name: string) =>
					Object.hasOwn(values, name) ? String(values[name]) : match,
				)
			: message;
	};
}
