/** The words of what only the page does, in the person's language. The interface has its own (shell/words.blood). */
export const say = (english, indonesian) => (document.documentElement.lang === "id" ? indonesian : english);

/** The name of a project. One that nobody gave a name says so. */
export const titleOf = (name) => (name && name !== "Untitled" ? name : say("Untitled", "Tanpa judul"));

/** How large a file is. */
export function sizeOf(bytes) {
	if (bytes < 1e6) return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
	const [many, unit] = bytes < 1e9 ? [bytes / 1e6, "MB"] : [bytes / 1e9, "GB"];
	return `${many < 100 ? Math.round(many * 10) / 10 : Math.round(many)} ${unit}`;
}
