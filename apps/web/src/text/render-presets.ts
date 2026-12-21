// Text styles from a finished render become presets: a style that made it into a final video is one the
// person uses. New text keeps the default style; the presets are there to apply.
import type { ParamValues } from "@/params";
import type { CompoundElement, TextElement, TScene } from "@/timeline";
import { DEFAULTS } from "@/timeline/defaults";
import { tracksShownBy } from "@/multicam/angles";
import { applyTextPreset, createTextPreset, loadTextPresets, saveTextPreset, type TextStylePreset } from "./presets";

/** The most styles one render saves, the most used first. */
export const MAX_RENDER_PRESETS = 8;
const NAME_MAX = 80;

/** A style as text that is the same for the same values, whatever their order. */
export const styleKey = (style: ParamValues) =>
	JSON.stringify(Object.keys(style).sort().map((key) => [key, style[key]]));

const without = (style: ParamValues, keys: readonly string[]) => Object.fromEntries(Object.entries(style).filter(([key]) => !keys.includes(key)));
/** What a new text or caption is given to fit its frame, whatever its style. */
const FITTED = ["fontSize", "caption.maxWidth", "caption.noOrphan"];
const NEW_TEXT = { ...DEFAULTS.text.element, id: "" } as TextElement;

let plainKey: string | undefined;
/** Whether a style is the default text's, apart from its size (a new text is sized to fit the frame). */
function isPlain(style: ParamValues): boolean {
	plainKey ??= styleKey(without(createTextPreset("plain", NEW_TEXT).style, ["fontSize"]));
	return styleKey(without(style, ["fontSize"])) === plainKey;
}

/**
 * Whether a style is what `preset` gives a new text. A preset may set only some of a style (the starter
 * ones do): the rest is as a new text has it, and what fits a text to its frame then does not count.
 */
function gives(preset: TextStylePreset, style: ParamValues): boolean {
	const fitted = FITTED.filter((key) => !(key in preset.style));
	try {
		return styleKey(without(createTextPreset("given", applyTextPreset(NEW_TEXT, preset)).style, fitted)) === styleKey(without(style, fitted));
	} catch {
		return false;
	}
}

/**
 * The distinct styles of the text shown in the video of `sceneId`, with the compound clips in it, the
 * most used first. Hidden text, text on hidden tracks, empty text, copies made for a transition and the
 * plain default style are left out. A style is read halfway through its text, past any in animation.
 */
export function renderedTextStyles({ scenes, sceneId }: { scenes: readonly TScene[]; sceneId: string }): ParamValues[] {
	const byId = new Map(scenes.map((scene) => [scene.id, scene]));
	const found = new Map<string, { style: ParamValues; count: number }>();
	const visited = new Set<string>();
	const visit = (id: string, piece: Pick<CompoundElement, "angle"> = {}) => {
		const scene = byId.get(id);
		const key = `${id} ${piece.angle ?? ""}`;
		if (!scene || visited.has(key)) return;
		visited.add(key);
		const tracks = tracksShownBy(scene, piece);
		for (const track of [...tracks.overlay, tracks.main]) {
			if ("hidden" in track && track.hidden) continue;
			for (const element of track.elements) {
				if ("hidden" in element && element.hidden) continue;
				if (element.type === "compound") {
					visit(element.sceneId, element);
					continue;
				}
				if (element.type !== "text" || element.transitionOf !== undefined || !String(element.params.content ?? "").trim()) continue;
				let style: ParamValues;
				try {
					style = createTextPreset("style", element, element.duration / 2).style;
				} catch {
					continue;
				}
				if (isPlain(style)) continue;
				const key = styleKey(style);
				const entry = found.get(key);
				if (entry) entry.count++;
				else found.set(key, { style, count: 1 });
			}
		}
	};
	visit(sceneId);
	return [...found.values()].sort((a, b) => b.count - a.count).map(({ style }) => style);
}

/**
 * The presets to save for `styles`: the first ones no preset gives yet (at most MAX_RENDER_PRESETS), named
 * `base`, then `base (2)` and on, never a name already taken, so no preset is replaced.
 */
export function newRenderPresets({ styles, existing, base }: { styles: ParamValues[]; existing: readonly TextStylePreset[]; base: string }): TextStylePreset[] {
	const saved = new Set(existing.map(({ style }) => styleKey(style)));
	const names = new Set(existing.map(({ name }) => name));
	// A preset name has no slashes or control characters, and room for a number.
	const stem = base.replace(/[\\/\x00-\x1f]/gu, "-").trim().slice(0, NAME_MAX - 6).trim();
	const presets: TextStylePreset[] = [];
	for (const style of styles) {
		if (presets.length === MAX_RENDER_PRESETS) break;
		const key = styleKey(style);
		if (saved.has(key) || existing.some((preset) => gives(preset, style))) continue;
		saved.add(key);
		let name = stem;
		for (let n = 2; names.has(name); n++) name = `${stem} (${n})`;
		names.add(name);
		presets.push({ name, style });
	}
	return presets;
}

/** Saves the styles of a finished render that are not presets yet; returns how many it saved. */
export async function saveRenderPresets({ scenes, sceneId, base }: { scenes: readonly TScene[]; sceneId: string; base: string }): Promise<number> {
	const styles = renderedTextStyles({ scenes, sceneId });
	if (styles.length === 0) return 0;
	const presets = newRenderPresets({ styles, existing: await loadTextPresets(), base });
	for (const preset of presets) await saveTextPreset(preset);
	return presets.length;
}
