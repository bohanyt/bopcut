// The names a file may have on every system, by the same rule as the package `media` (media/names.blood): Windows
// refuses some letters and some whole names. For what the server names itself.

/** Whether Windows keeps this name for a device, with any ending: "nul.txt" is one of them. */
export const isDevice = (name) => /^\s*(con|prn|aux|nul|com[1-9]|lpt[1-9])\s*(\.|$)/i.test(name);

/** A name every system takes for a file. */
export function safeName(wanted) {
	const parts = String(wanted).replace(/[\n\r\t]/g, " ").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").split(".");
	while (parts.length && !parts.at(-1).trim()) parts.pop();
	const name = parts.join(".").trim();
	return !name ? "file" : isDevice(name) ? `_${name}` : name;
}
