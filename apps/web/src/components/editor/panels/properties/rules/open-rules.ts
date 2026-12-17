// Opening *Moves by itself* of a property from outside Properties: a keyframe's menu.
import { parseMaskParamPath } from "@/animation/mask-param-channel";
import type { AnimationPath, SelectedKeyframeRef } from "@/animation/types";
import { usePhoneSheet } from "@/components/editor/phone-sheet";
import type { EditorCore } from "@/core";
import type { TimelineElement } from "@/timeline";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import { usePropertiesStore } from "../stores/properties-store";
import { useRulesPanelStore } from "../stores/rules-panel-store";
import { canHaveRule, partnerOf } from "./rule-settings";

const PLACED = /^(transform\.|shake\.|opacity$)/;
/** What a solid has: a 3D model, or text in 3D. */
const SOLID = /^(text3d\.|rotation[XYZ]$|model|camera|light|ambient|flat|toon|sky)/;

/** The part of Properties with the field of this property; nothing for one that has no field. */
export function partWith(element: TimelineElement, path: AnimationPath): string | undefined {
	if (path === "typewriter") return undefined;
	if (path === "volume") return "audio";
	if (path.startsWith("masks.")) return "masks";
	if (path.startsWith("effects.") || element.type === "effect") return "effects";
	if (path.startsWith("params.")) return "graphic";
	if (PLACED.test(path)) return "transform";
	if (SOLID.test(path)) return element.type === "text" ? "text3d" : "model3d";
	return element.type === "text" ? "text" : undefined;
}

/** The one property these keyframes are of, where it can move by itself: X and Y of the same setting count as one. */
export function ruledProperty(element: TimelineElement | undefined, keyframes: readonly SelectedKeyframeRef[]): AnimationPath | undefined {
	const [path, ...others] = [...new Set(keyframes.map(({ propertyPath }) => propertyPath))];
	if (!element || !path || keyframes.some(({ elementId }) => elementId !== element.id)) return undefined;
	if (others.length > 1 || (others.length === 1 && partnerOf(element, path)?.path !== others[0])) return undefined;
	const target = resolveAnimationTarget({ element, path });
	return target && partWith(element, path) && canHaveRule(target.param, element.animations, path) ? path : undefined;
}

/** Selects the clip, shows the property in Properties (on a phone, in the sheet) and opens its panel. */
export function openRules({ editor, trackId, element, path, phone }: { editor: EditorCore; trackId: string; element: TimelineElement; path: AnimationPath; phone: boolean }) {
	const tabId = partWith(element, path);
	if (!tabId) return;
	editor.selection.setSelectedElements({ elements: [{ trackId, elementId: element.id }] });
	const mask = parseMaskParamPath({ propertyPath: path });
	if (mask) editor.selection.setActiveMask({ elementId: element.id, maskId: mask.maskId });
	useRulesPanelStore.getState().ask({ elementId: element.id, path });
	// Not `openTab`: in the one list of properties it scrolls to the part's title, and the panel scrolls to itself.
	usePropertiesStore.getState().setActiveTab({ elementType: element.type, tabId });
	if (phone) usePhoneSheet.getState().setSheet("properties");
}
