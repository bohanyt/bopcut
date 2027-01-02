// The text of a file of captions, for the page and the server.

/** Older programs write such a file in the letters of Windows, or with two bytes for each. */
export function textOf(bytes) {
	const [one, two] = bytes;
	if (one === 0xff && two === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
	if (one === 0xfe && two === 0xff) return new TextDecoder("utf-16be").decode(bytes);
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		return new TextDecoder("windows-1252").decode(bytes);
	}
}
