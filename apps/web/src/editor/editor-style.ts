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

/** The styles in which a picked transition plays once around its cut, as CapCut and Filmora do. */
const PLAY_TRANSITION_ON_PICK: readonly EditorStyle[] = ["bopcut", "capcut", "filmora"];

/** Whether a transition plays once it is picked; Premiere Pro and After Effects leave that to the person. */
export function playsTransitionOnPick(style: EditorStyle): boolean {
	return PLAY_TRANSITION_ON_PICK.includes(style);
}
