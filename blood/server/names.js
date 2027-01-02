// The names a file may have on every system, by the same rule as the package `media` (media/names.blood): Windows
// refuses some letters and some whole names. For what the server names itself.

/**
 * Letters nobody sees, or that turn the ones around them. What holds an emoji together stays: the joiner between two
 * pictures, and one sign after a letter that says how it is drawn.
 */
const HIDDEN = /(?!(?<=\p{ExtPict}[\ufe0f\p{EMod}]?)\u200d\p{ExtPict}|(?<=[^\s\p{C}\p{DI}])\p{VS})[\p{Cf}\p{DI}]/gu;

/** A text from outside without them. */
export const shown = (text) => String(text).toWellFormed().replace(HIDDEN, "");

/** A text from outside as one line of at most `most` characters that says all it holds; "" for what is no text. */
export const line = (value, most) => (typeof value === "string" ? [...shown(value).replace(/[\s\p{Cc}]+/gu, " ").trim()].slice(0, most).join("").trim() : "");

/** Whether Windows keeps this name for a device, with any ending: "nul.txt" is one of them. */
export const isDevice = (name) => /^\s*(con|prn|aux|nul|con(?:in|out)\$|(?:com|lpt)[1-9¹²³])\s*(\.|$)/i.test(name);

/** A name every system takes for a file, without signs that turn the letters around them. */
export function safeName(wanted) {
	const parts = String(wanted).replace(/[\n\r\t]/g, " ").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, "_").split(".");
	while (parts.length && !parts.at(-1).trim()) parts.pop();
	const name = parts.join(".").trim();
	return !name ? "file" : isDevice(name) ? `_${name}` : name;
}
