/**
 * Editor styles: the editor laid out like another video editor, for people who know that one.
 * bopcut's own style is the default and changes nothing.
 */
export const EDITOR_STYLES = ["bopcut", "premiere", "after-effects", "filmora", "capcut"] as const;
export type EditorStyle = (typeof EDITOR_STYLES)[number];

export const EDITOR_STYLE_COOKIE = "bopcut_editor_style";

/** Product names: the same in every language. */
export const EDITOR_STYLE_NAMES: Record<EditorStyle, string> = {
	bopcut: "bopcut",
	premiere: "Premiere Pro",
	"after-effects": "After Effects",
	filmora: "Filmora",
	capcut: "CapCut",
};

export function isEditorStyle(value: unknown): value is EditorStyle {
	return typeof value === "string" && (EDITOR_STYLES as readonly string[]).includes(value);
}

export function resolveEditorStyle(cookie: string | undefined): EditorStyle {
	return isEditorStyle(cookie) ? cookie : "bopcut";
}

/**
 * Puts the chosen style's arrangement in place, then remembers the style. The panels keep the
 * arrangement being left, so a return to that style brings the panels back as the person had them.
 */
export function chooseEditorStyle({
	from,
	to,
	setStyle,
	switchStyleLayout,
}: {
	from: EditorStyle;
	to: EditorStyle;
	setStyle: (style: EditorStyle) => void;
	switchStyleLayout: (args: { from: EditorStyle; to: EditorStyle }) => void;
}): boolean {
	if (from === to) return false;
	switchStyleLayout({ from, to });
	setStyle(to);
	return true;
}
