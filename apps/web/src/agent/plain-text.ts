// A title that an agent adds with nothing but its words, size and color shows in the plain default font. That is
// what makes a finished edit look unfinished, and nothing is wrong enough for a check of the timeline to say so.

/** Any of these says that somebody chose how the text looks. */
const STYLED = /^(fontFamily|fontWeight|fontStyle|textCase|letterSpacing|stroke|background|shadow|glow|gradient)(\.|$)/;

/** What to say about a text put on the timeline with `params` only; none when its looks were chosen, or it is a caption. */
export function plainTextWarning({ element, params, label }: {
	element: { type: string; captionOf?: unknown }; params: Record<string, unknown> | undefined; label: string;
}): string[] {
	if (element.type !== "text" || element.captionOf || Object.keys(params ?? {}).some((key) => STYLED.test(key))) return [];
	return [`${label} is in the plain default font. A title looks designed with {"op":"template","template":"slab-hook","start":0,"duration":3,"fields":{"title":"…"}} instead ` +
		`(list_templates has more), or set params fontFamily "Montserrat" and fontWeight "bold". Meant plain? Set fontFamily "Arial".`];
}
