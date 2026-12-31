/** The words of what only the page does, in the person's language. The interface has its own (shell/words.blood). */
export const say = (english, indonesian) => (document.documentElement.lang === "id" ? indonesian : english);

/** What a page without a server says of what it can't do. */
export const onlyInstalled = (what, indonesian) => say(`${what} in the installed version.`, `${indonesian} cuma bisa di versi yang dipasang.`);

/** The name of a project. One that nobody gave a name says so. */
export const titleOf = (name) => (name && name !== "Untitled" ? name : say("Untitled", "Tanpa judul"));

/** How large a file is. */
export function sizeOf(bytes) {
	if (bytes < 1e6) return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
	const [many, unit] = bytes < 1e9 ? [bytes / 1e6, "MB"] : [bytes / 1e9, "GB"];
	return `${many < 100 ? Math.round(many * 10) / 10 : Math.round(many)} ${unit}`;
}

/**
 * Whether who was never here gets Indonesian: by the language of the browser, or by a computer that keeps the time of
 * Indonesia, as many there have a browser in English.
 */
export const speaksIndonesian = () => navigator.languages.some((one) => one.startsWith("id")) || /^Asia\/(Jakarta|Pontianak|Makassar|Ujung_Pandang|Jayapura)$/.test(Intl.DateTimeFormat().resolvedOptions().timeZone);
