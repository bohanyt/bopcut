import type { StaticMessageKey } from "@/i18n/translate";
import type {
	AnimationPath,
	ElementAnimations,
} from "@/animation/types";
import type { TimelineElement, TimelineTrack } from "@/timeline";
import { parseEffectParamPath, parseMaskParamPath } from "@/animation";
import { effectsRegistry } from "@/effects";
import { graphicsRegistry } from "@/graphics";
import { getMaskDefinition } from "@/masks";
import { maskKeyParams } from "@/masks/at-time";
import { maskNumber } from "@/masks/modes";
import { getElementParams } from "@/params/registry";
import { isAnimationPath, isPathAnimated } from "@/animation";
import { KEYFRAME_LANE_HEIGHT_PX } from "./layout";

export interface ExpandedRow {
	propertyPath: AnimationPath;
	labelKey?: StaticMessageKey;
	fallbackLabel?: string;
	/** What the setting is of, where its own name does not say: a mask's shape. */
	ofKey?: StaticMessageKey;
	/** Which one, where the clip has several masks of that shape. */
	ofNumber?: number;
}

/** A lane's name: "Opacity", or with what it is of, "Rectangle · Width" ("Rectangle 2 · Width" among several). */
export function rowLabel(row: ExpandedRow, t: (key: StaticMessageKey) => string): string {
	const label = row.labelKey ? t(row.labelKey) : row.fallbackLabel ?? row.propertyPath;
	return row.ofKey ? `${t(row.ofKey)}${row.ofNumber ? ` ${row.ofNumber}` : ""} · ${label}` : label;
}

interface PropertyGroupDefinition {
	matchesPath: (path: AnimationPath) => boolean;
}

const PROPERTY_GROUPS: PropertyGroupDefinition[] = [
	{ matchesPath: (path) => path.startsWith("transform.") || path === "opacity" },
	{ matchesPath: (path) => path === "volume" || path === "color" },
	{ matchesPath: (path) => path.startsWith("background.") },
	{ matchesPath: (path) => path.startsWith("params.") },
	{ matchesPath: (path) => path.startsWith("effects.") },
	{ matchesPath: (path) => path.startsWith("masks.") },
];
/** Those of no group (a text's size, the turn of a 3D model, a shake), after the others. */
const OTHERS: PropertyGroupDefinition = { matchesPath: (path) => !PROPERTY_GROUPS.some((group) => group.matchesPath(path)) };

const PROPERTY_LABELS: Partial<Record<string, StaticMessageKey>> = {
	"transform.positionX": "params.positionX",
	"transform.positionY": "params.positionY",
	"transform.scaleX": "params.scaleX",
	"transform.scaleY": "params.scaleY",
	"transform.rotate": "params.rotation",
	opacity: "params.opacity",
	volume: "params.volume",
	color: "common.color",
	"background.color": "timeline.bgColor",
	"background.paddingX": "timeline.bgPadX",
	"background.paddingY": "timeline.bgPadY",
	"background.offsetX": "timeline.bgOffsetX",
	"background.offsetY": "timeline.bgOffsetY",
	"background.cornerRadius": "params.cornerRadius",
	"shake.intensity": "timeline.shake",
	typewriter: "params.typed",
};

function getExpandedRow(element: TimelineElement, path: AnimationPath): ExpandedRow {
	const effectPath = parseEffectParamPath({ propertyPath: path });
	if (effectPath) {
		const effect = "effects" in element && element.effects?.find(({ id }) => id === effectPath.effectId);
		const definition = effect && effectsRegistry.has(effect.type) ? effectsRegistry.get(effect.type) : undefined;
		const param = definition?.params.find(({ key }) => key === effectPath.paramKey);
		return { propertyPath: path, labelKey: param?.labelKey, fallbackLabel: effectPath.paramKey };
	}
	const maskPath = parseMaskParamPath({ propertyPath: path });
	if (maskPath) {
		const masks = ("masks" in element && element.masks) || [];
		const mask = masks.find(({ id }) => id === maskPath.maskId);
		const param = mask && maskKeyParams(mask.type).find(({ key }) => key === maskPath.paramKey);
		return { propertyPath: path, labelKey: param?.labelKey, fallbackLabel: maskPath.paramKey, ofKey: mask && getMaskDefinition(mask.type).nameKey, ofNumber: mask && maskNumber(masks, mask) };
	}
	if ((element.type === "graphic" || element.type === "effect") && path.startsWith("params.")) {
		const paramKey = path.slice("params.".length);
		const definition = element.type === "graphic"
			? graphicsRegistry.has(element.definitionId) ? graphicsRegistry.get(element.definitionId) : undefined
			: effectsRegistry.has(element.effectType) ? effectsRegistry.get(element.effectType) : undefined;
		const param = definition?.params.find(({ key }) => key === paramKey);
		return { propertyPath: path, labelKey: param?.labelKey, fallbackLabel: paramKey };
	}
	const labelKey = PROPERTY_LABELS[path] ?? getElementParams({ element }).find(({ key }) => key === path)?.labelKey;
	return { propertyPath: path, labelKey };
}

export function getExpandedRows({
	animations,
}: {
	animations: ElementAnimations | undefined;
}): ExpandedRow[] {
	// One that moves by itself has a lane without keyframes too: its curve.
	const propertyPaths = Object.keys(animations ?? {}).filter((propertyPath) => isAnimationPath(propertyPath) && isPathAnimated({ animations, propertyPath }));
	if (propertyPaths.length === 0) return [];

	const rows: ExpandedRow[] = [];

	for (const group of [...PROPERTY_GROUPS, OTHERS]) {
		const groupPaths = propertyPaths.filter((path) =>
			group.matchesPath(path),
		);
		for (const path of groupPaths) {
			rows.push({ propertyPath: path });
		}
	}

	return rows;
}

/** The keyframe lanes of one clip, each named like its property in the Properties panel. */
export function getElementExpandedRows({ element }: { element: TimelineElement }): ExpandedRow[] {
	return getExpandedRows({ animations: element.animations }).map(({ propertyPath }) => getExpandedRow(element, propertyPath));
}

export function getExpansionHeight({ rows }: { rows: ExpandedRow[] }): number {
	return rows.length * KEYFRAME_LANE_HEIGHT_PX;
}

export function computeTrackExpansionHeight({
	track,
	expandedElementIds,
}: {
	track: TimelineTrack;
	expandedElementIds: Set<string>;
}): number {
	if (expandedElementIds.size === 0) return 0;
	let maxHeight = 0;
	for (const element of track.elements) {
		if (!expandedElementIds.has(element.id)) continue;
		const rows = getExpandedRows({ animations: element.animations });
		maxHeight = Math.max(maxHeight, getExpansionHeight({ rows }));
	}
	return maxHeight;
}

export function getTrackExpandedRows({
	track,
	expandedElementIds,
}: {
	track: TimelineTrack;
	expandedElementIds: Set<string>;
}): ExpandedRow[] {
	if (expandedElementIds.size === 0) return [];
	let maxHeight = 0;
	let maxRows: ExpandedRow[] = [];
	let expandedElement: TimelineElement | undefined;

	for (const element of track.elements) {
		if (!expandedElementIds.has(element.id)) continue;
		const rows = getExpandedRows({ animations: element.animations });
		const height = getExpansionHeight({ rows });
		if (height > maxHeight) {
			maxHeight = height;
			maxRows = rows;
			expandedElement = element;
		}
	}

	return expandedElement
		? maxRows.map(({ propertyPath }) => getExpandedRow(expandedElement, propertyPath))
		: maxRows;
}

const NO_EXPANDED_IDS: ReadonlySet<string> = new Set();

/**
 * Each track's clips whose keyframe lanes are open. A track whose clips with open lanes are the same as
 * before keeps the same Set, and one without any gets a shared empty Set, so an edit no longer gives
 * every row's clips (TimelineTrackContent) a new set while any lane is open. `previous` is the last result.
 */
export function expandedIdsByTrack({
	tracks,
	expandedElementIds,
	previous,
}: {
	tracks: readonly { id: string; elements: readonly { id: string }[] }[];
	expandedElementIds: ReadonlySet<string>;
	previous: ReadonlyMap<string, ReadonlySet<string>>;
}): Map<string, ReadonlySet<string>> {
	return new Map(tracks.map(({ id, elements }) => {
		if (expandedElementIds.size === 0) return [id, NO_EXPANDED_IDS];
		const ids = elements.filter((element) => expandedElementIds.has(element.id)).map((element) => element.id);
		if (ids.length === 0) return [id, NO_EXPANDED_IDS];
		const before = previous.get(id);
		if (before?.size === ids.length && ids.every((elementId) => before.has(elementId))) return [id, before];
		return [id, new Set(ids)];
	}));
}
