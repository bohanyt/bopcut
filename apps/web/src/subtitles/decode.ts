/**
 * The text of a subtitle file. Most are UTF-8; Notepad's "Unicode" is UTF-16 with a mark at its start, and older
 * files hold Western European letters as Windows-1252, which is never valid UTF-8 once a letter has an accent.
 */
export function decodeSubtitleFile(bytes: Uint8Array): string {
	if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
	if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		return new TextDecoder("windows-1252").decode(bytes);
	}
}
