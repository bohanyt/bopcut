/**
 * Editor styles: the editor laid out like another video editor, for people who know that one.
 * bopcut's own style is the default and changes nothing.
 */
export const EDITOR_STYLES = ["bopcut", "premiere", "after-effects", "resolve", "filmora", "capcut"] as const;
export type EditorStyle = (typeof EDITOR_STYLES)[number];

export const EDITOR_STYLE_COOKIE = "bopcut_editor_style";

/** Product names: the same in every language. */
export const EDITOR_STYLE_NAMES: Record<EditorStyle, string> = {
	bopcut: "bopcut",
	premiere: "Premiere Pro",
	"after-effects": "After Effects",
	resolve: "DaVinci Resolve",
	filmora: "Filmora",
	capcut: "CapCut",
};

export function isEditorStyle(value: unknown): value is EditorStyle {
	return typeof value === "string" && (EDITOR_STYLES as readonly string[]).includes(value);
}

export function resolveEditorStyle(cookie: string | undefined): EditorStyle {
	return isEditorStyle(cookie) ? cookie : "bopcut";
}

/** The style of this page, for code outside React (the page keeps it on its root element). */
export const pageEditorStyle = (): EditorStyle =>
	resolveEditorStyle(typeof document !== "undefined" ? document.documentElement?.dataset?.editorStyle : undefined);

/** The styles whose properties panel is one list, as Premiere Pro's and After Effects' Effect Controls are. */
const PROPERTIES_AS_LIST: readonly EditorStyle[] = ["bopcut", "premiere", "after-effects"];

/** Whether a clip's properties are one list with icons that jump in it; CapCut, Filmora and DaVinci Resolve keep a tab each. */
export function propertiesAsList(style: EditorStyle): boolean {
	return PROPERTIES_AS_LIST.includes(style);
}

/** The styles in which a picked transition plays once around its cut, as CapCut and Filmora do. */
const PLAY_TRANSITION_ON_PICK: readonly EditorStyle[] = ["bopcut", "capcut", "filmora"];

/** Whether a transition plays once it is picked; the others leave that to the person. */
export function playsTransitionOnPick(style: EditorStyle): boolean {
	return PLAY_TRANSITION_ON_PICK.includes(style);
}

/** The styles whose app closes the gaps on its main track by itself, as bopcut does; Premiere Pro, After Effects and DaVinci Resolve leave them. */
const RIPPLES_MAIN: readonly EditorStyle[] = ["bopcut", "filmora", "capcut"];

/** Whether a new Editing project closes the gaps that edits leave on Main (#1722). */
export function ripplesMainByDefault(style: EditorStyle): boolean {
	return RIPPLES_MAIN.includes(style);
}

/** The styles in which a mouse trims any clip at its edge, as Premiere Pro, After Effects, DaVinci Resolve and Filmora do. */
const TRIM_ANY_CLIP_EDGE: readonly EditorStyle[] = ["premiere", "after-effects", "resolve", "filmora"];

/** Whether an unselected clip's edge trims it; bopcut and CapCut trim only the selected clip (an edge drag moves the others). */
export function trimsAnyClipEdge(style: EditorStyle): boolean {
	return TRIM_ANY_CLIP_EDGE.includes(style);
}

/** Whether the Assets tabs are a named row on top, as in every app but bopcut (a strip of icons beside them). Those apps also always show a track's mute, hide and lock. */
export function tabsOnTop(style: EditorStyle): boolean {
	return style !== "bopcut";
}

/** How the Assets tabs on top are drawn: words alone, an icon beside its word, or an icon over it. */
export function assetTabLook(style: EditorStyle): "words" | "beside" | "over" {
	return isAdobeStyle(style) ? "words" : style === "resolve" ? "beside" : "over";
}

/** Adobe's apps: panel titles as underlined words, a layer or clip's values in blue. */
export function isAdobeStyle(style: EditorStyle): boolean {
	return style === "premiere" || style === "after-effects";
}

/** Whether the playhead's time is beside the ruler, as in Adobe's apps and DaVinci Resolve. */
export function timeBesideRuler(style: EditorStyle): boolean {
	return isAdobeStyle(style) || style === "resolve";
}

/** Where a clip has its name in a bar of its own: above its picture in Premiere Pro, Filmora and CapCut, under it in DaVinci Resolve. bopcut writes it on the picture. */
export function clipNameBar(style: EditorStyle): "top" | "bottom" | null {
	if (style === "resolve") return "bottom";
	return style === "premiere" || style === "filmora" || style === "capcut" ? "top" : null;
}

/** Whether a clip has its length after its name, as CapCut's do. */
export function clipShowsLength(style: EditorStyle): boolean {
	return style === "capcut";
}

/** Whether a picture or video is a plain thin bar on the timeline, as After Effects' layers are. */
export function clipsAsBars(style: EditorStyle): boolean {
	return style === "after-effects";
}

/** A track's number as the style's app writes it: V1 (Main), V2… and A1… in Premiere Pro and DaVinci Resolve, 1, 2… from the top in After Effects. */
export function trackNumber(style: EditorStyle, { index, main }: { index: number; main: number }): string | null {
	if (style === "premiere" || style === "resolve") return index > main ? `A${index - main}` : `V${main - index + 1}`;
	return style === "after-effects" ? String(index + 1) : null;
}

export type EditorPanel = "properties" | "preview" | "timeline";

/** Whether the style's app writes this panel's name above it: Adobe's and DaVinci Resolve on every panel, Filmora and CapCut on the player. */
export function hasPanelTitle(style: EditorStyle, panel: EditorPanel): boolean {
	return isAdobeStyle(style) || style === "resolve" || (panel === "preview" && style !== "bopcut");
}

/** Whether a bar to scrub the whole video is under the picture, as in Premiere Pro, DaVinci Resolve and Filmora. */
export function scrubsUnderPreview(style: EditorStyle): boolean {
	return style === "premiere" || style === "resolve" || style === "filmora";
}

/** Whether the playhead carries a scissors button that splits there, as Filmora's does. */
export function splitsOnPlayhead(style: EditorStyle): boolean {
	return style === "filmora";
}

/** Whether Main's track header has a button for the video's cover, as CapCut's does. */
export function coverOnMain(style: EditorStyle): boolean {
	return style === "capcut";
}
