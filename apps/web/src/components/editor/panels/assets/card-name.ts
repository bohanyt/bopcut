const HEAD = 16;

/**
 * A file name short enough for an asset card: its first characters, an ellipsis and its extension
 * (or its last three characters without one). A name that would not get shorter stays whole.
 */
export function cardName(name: string): string {
	const dot = name.lastIndexOf(".");
	const tail = dot > 0 && name.length - dot <= 6 ? name.slice(dot) : name.slice(-3);
	return name.length > HEAD + 1 + tail.length ? `${name.slice(0, HEAD)}…${tail}` : name;
}
