import type { StaticMessageKey } from "@/i18n/translate";
import {
	getCurveHandlesForNormalizedCubicBezier,
	getEditableScalarChannels,
	getNormalizedCubicBezierForScalarSegment,
	getScalarKeyframeContext,
	updateScalarKeyframeCurve,
} from "@/animation";
import { getChannelsFromData } from "@/animation/channel-data";
import { isScalarChannel } from "@/animation/interpolation";
import type {
	AnimationPath,
	ElementAnimations,
	NormalizedCubicBezier,
	ScalarCurveKeyframePatch,
	ScalarGraphKeyframeContext,
	SelectedKeyframeRef,
} from "@/animation/types";
import type { SceneTracks, TimelineElement } from "@/timeline";
import { resolveAnimationTarget } from "@/timeline/animation-targets";
import { bounceSegment } from "@/animation/bounce";

const GRAPH_LINEAR_CURVE: NormalizedCubicBezier = [0, 0, 1, 1];
const FLAT_VALUE_EPSILON = 1e-6;
const LINEAR_CURVE_EPSILON = 1e-6;

export type GraphEditorUnavailableReason =
	| "no-keyframe-selected"
	| "multiple-keyframes-selected"
	| "selected-keyframes-span-multiple-elements"
	| "selected-keyframes-are-not-adjacent"
	| "selected-properties-have-no-shared-component"
	| "selected-element-missing"
	| "selected-element-has-no-animations"
	| "selected-keyframe-has-no-scalar-channel"
	| "selected-keyframe-missing-on-channel"
	| "selected-keyframe-has-no-next-segment"
	| "selected-segment-is-hold"
	| "selected-segment-is-flat";

export interface GraphEditorComponentOption {
	key: string;
	labelKey?: StaticMessageKey;
}

interface GraphEditorPropertyOption {
	key: string;
	labelKey?: StaticMessageKey;
	context: ScalarGraphKeyframeContext;
	allContexts: ScalarGraphKeyframeContext[];
}

export interface GraphEditorResolvedSegment {
	propertyPath: SelectedKeyframeRef["propertyPath"];
	keyframeId: string;
	context: ScalarGraphKeyframeContext;
	allContexts: ScalarGraphKeyframeContext[];
	cubicBezier: NormalizedCubicBezier;
	referenceSpanValue: number;
}

interface GraphEditorBaseSelectionState {
	componentOptions: GraphEditorComponentOption[];
	activeComponentKey: string | null;
}

export interface GraphEditorUnavailableState
	extends GraphEditorBaseSelectionState {
	status: "unavailable";
	reason: GraphEditorUnavailableReason;
	messageKey: StaticMessageKey;
}

export interface GraphEditorReadyState extends GraphEditorBaseSelectionState {
	status: "ready";
	trackId: string;
	elementId: string;
	element: TimelineElement;
	segments: GraphEditorResolvedSegment[];
	cubicBezier: NormalizedCubicBezier;
}

export type GraphEditorSelectionState =
	| GraphEditorUnavailableState
	| GraphEditorReadyState;

export interface GraphEditorCurvePatch {
	keyframeId: string;
	patch: ScalarCurveKeyframePatch;
}

function createUnavailableState({
	reason,
	messageKey,
	componentOptions = [],
	activeComponentKey = null,
}: {
	reason: GraphEditorUnavailableReason;
	messageKey: StaticMessageKey;
	componentOptions?: GraphEditorComponentOption[];
	activeComponentKey?: string | null;
}): GraphEditorUnavailableState {
	return {
		status: "unavailable",
		reason,
		messageKey,
		componentOptions,
		activeComponentKey,
	};
}

function findElementByKeyframe({
	tracks,
	keyframe,
}: {
	tracks: SceneTracks;
	keyframe: SelectedKeyframeRef;
}): { element: TimelineElement; trackId: string; elementId: string } | null {
	for (const track of [...tracks.overlay, tracks.main, ...tracks.audio]) {
		if (track.id !== keyframe.trackId) {
			continue;
		}

		const element = track.elements.find(
			(trackElement) => trackElement.id === keyframe.elementId,
		);
		if (!element) {
			return null;
		}

		return {
			element,
			trackId: track.id,
			elementId: element.id,
		};
	}

	return null;
}

function findKeyframeTime({
	animations,
	propertyPath,
	keyframeId,
}: {
	animations: ElementAnimations;
	propertyPath: AnimationPath;
	keyframeId: string;
}): number | null {
	const data = animations[propertyPath];
	for (const channel of getChannelsFromData({ data })) {
		if (!channel || !isScalarChannel(channel)) continue;
		const key = channel.keys.find((k) => k.id === keyframeId);
		if (key !== undefined) return key.time;
	}

	return null;
}

function groupSelectedKeyframesByProperty({
	selectedKeyframes,
}: {
	selectedKeyframes: SelectedKeyframeRef[];
}) {
	const groups = new Map<
		string,
		{
			trackId: string;
			elementId: string;
			propertyPath: SelectedKeyframeRef["propertyPath"];
			keyframes: SelectedKeyframeRef[];
		}
	>();

	for (const keyframe of selectedKeyframes) {
		const groupKey = `${keyframe.trackId}:${keyframe.elementId}:${keyframe.propertyPath}`;
		const existingGroup = groups.get(groupKey);
		if (existingGroup) {
			existingGroup.keyframes.push(keyframe);
			continue;
		}

		groups.set(groupKey, {
			trackId: keyframe.trackId,
			elementId: keyframe.elementId,
			propertyPath: keyframe.propertyPath,
			keyframes: [keyframe],
		});
	}

	return [...groups.values()];
}


/**
 * Returns the absolute value span of the nearest non-flat adjacent segment,
 * used as the Y-axis scale when editing a flat segment in the graph editor.
 * Falls back to 1.0 if all surrounding segments are also flat.
 */
function keepsItsValue(context: ScalarGraphKeyframeContext): boolean {
	return context.nextKey !== null && Math.abs(context.nextKey.value - context.keyframe.value) <= FLAT_VALUE_EPSILON;
}

function getReferenceSpanValue({
	context,
}: {
	context: ScalarGraphKeyframeContext;
}): number {
	const sorted = [...context.channel.keys].sort((a, b) => a.time - b.time);
	const leftIndex = sorted.findIndex((k) => k.id === context.keyframe.id);
	const rightIndex = context.nextKey
		? sorted.findIndex((k) => k.id === context.nextKey?.id)
		: -1;

	for (let i = leftIndex - 1; i >= 0; i--) {
		const span = Math.abs(sorted[i + 1].value - sorted[i].value);
		if (span > FLAT_VALUE_EPSILON) return span;
	}

	if (rightIndex !== -1) {
		for (let i = rightIndex; i < sorted.length - 1; i++) {
			const span = Math.abs(sorted[i + 1].value - sorted[i].value);
			if (span > FLAT_VALUE_EPSILON) return span;
		}
	}

	return 1.0;
}

interface GraphEditorPropertySelection {
	propertyPath: SelectedKeyframeRef["propertyPath"];
	keyframeId: string;
	secondaryKeyframeId: string | null;
	options: GraphEditorPropertyOption[];
}

function resolvePropertySelection({
	element,
	propertyKeyframes,
}: {
	element: TimelineElement;
	propertyKeyframes: ReturnType<
		typeof groupSelectedKeyframesByProperty
	>[number];
}):
	| GraphEditorPropertySelection
	| {
			reason: GraphEditorUnavailableReason;
			messageKey: StaticMessageKey;
	  } {
	if (propertyKeyframes.keyframes.length > 2) {
		return {
			reason: "multiple-keyframes-selected",
			messageKey: "graph.selectTwo",
		};
	}

	if (!element.animations) {
		return {
			reason: "selected-element-has-no-animations",
			messageKey: "graph.noGraph",
		};
	}

	const scalarResult = getEditableScalarChannels({
		animations: element.animations,
		propertyPath: propertyKeyframes.propertyPath,
	});
	if (!scalarResult || scalarResult.channels.length === 0) {
		return {
			reason: "selected-keyframe-has-no-scalar-channel",
			messageKey: "graph.noChannel",
		};
	}

	const primaryKeyframe = propertyKeyframes.keyframes[0];
	let resolvedKeyframeId = primaryKeyframe.keyframeId;
	let secondaryKeyframeId =
		propertyKeyframes.keyframes.length === 2
			? propertyKeyframes.keyframes[1].keyframeId
			: null;

	if (secondaryKeyframeId !== null) {
		const time1 = findKeyframeTime({
			animations: element.animations,
			propertyPath: propertyKeyframes.propertyPath,
			keyframeId: primaryKeyframe.keyframeId,
		});
		const time2 = findKeyframeTime({
			animations: element.animations,
			propertyPath: propertyKeyframes.propertyPath,
			keyframeId: secondaryKeyframeId,
		});
		if (time2 !== null && (time1 === null || time2 < time1)) {
			resolvedKeyframeId = secondaryKeyframeId;
			secondaryKeyframeId = primaryKeyframe.keyframeId;
		}
	}

	const { easingMode, channels: scalarChannels } = scalarResult;
	const contexts = scalarChannels.flatMap((channel) => {
		const context = getScalarKeyframeContext({
			animations: element.animations,
			propertyPath: propertyKeyframes.propertyPath,
			componentKey: channel.componentKey,
			keyframeId: resolvedKeyframeId,
		});
		if (!context) {
			return [];
		}

		return [
			{
				context,
				option: {
					key: channel.componentKey,
					labelKey: channel.componentKey === "value" ? "graph.value" as const : undefined,
				},
			},
		];
	});

	if (contexts.length === 0) {
		return {
			reason: "selected-keyframe-missing-on-channel",
			messageKey: "graph.notEditable",
		};
	}

	// For shared-easing bindings (e.g. color), all components always use the same
	// curve. Collapse them to a single "value" option so the key is compatible with
	// single-component scalar bindings (e.g. opacity), enabling mixed selections.
	const options =
		easingMode === "shared"
			? [
					{
						key: "value",
						labelKey: "graph.curve" as const,
						// The curve shown is read from a channel that changes over the segment: one that keeps
						// its value only carries the curve's timing.
						context: (contexts.find(({ context }) => !keepsItsValue(context)) ?? contexts[0]).context,
						allContexts: contexts.map(({ context }) => context),
					},
				]
			: contexts.map(({ context, option }) => ({
					key: option.key,
					labelKey: option.labelKey,
					context,
					allContexts: [context],
				}));

	return {
		propertyPath: propertyKeyframes.propertyPath,
		keyframeId: resolvedKeyframeId,
		secondaryKeyframeId,
		options,
	};
}

function isLinearCurve({
	cubicBezier,
}: {
	cubicBezier: NormalizedCubicBezier;
}): boolean {
	return (
		Math.abs(cubicBezier[0]) <= LINEAR_CURVE_EPSILON &&
		Math.abs(cubicBezier[1]) <= LINEAR_CURVE_EPSILON &&
		Math.abs(cubicBezier[2] - 1) <= LINEAR_CURVE_EPSILON &&
		Math.abs(cubicBezier[3] - 1) <= LINEAR_CURVE_EPSILON
	);
}

function resolveSegmentForOption({
	propertySelection,
	componentKey,
}: {
	propertySelection: GraphEditorPropertySelection;
	componentKey: string;
}):
	| {
			segment: GraphEditorResolvedSegment;
	  }
	| {
			reason: GraphEditorUnavailableReason;
			messageKey: StaticMessageKey;
	  } {
	const option = propertySelection.options.find(
		(propertyOption) => propertyOption.key === componentKey,
	);
	if (!option) {
		return {
			reason: "selected-properties-have-no-shared-component",
			messageKey: "graph.noSharedChannel",
		};
	}

	if (!option.context.nextKey) {
		return {
			reason: "selected-keyframe-has-no-next-segment",
			messageKey: "graph.noOutgoing",
		};
	}

	if (
		propertySelection.secondaryKeyframeId !== null &&
		option.context.nextKey.id !== propertySelection.secondaryKeyframeId
	) {
		return {
			reason: "selected-keyframes-are-not-adjacent",
			messageKey: "graph.notAdjacent",
		};
	}

	if (option.context.keyframe.segmentToNext === "step") {
		return {
			reason: "selected-segment-is-hold",
			messageKey: "graph.holdSegment",
		};
	}

	// Keyframes stacked at one time leave no segment to shape, whatever its type.
	if (option.context.nextKey.time === option.context.keyframe.time) {
		return {
			reason: "selected-segment-is-flat",
			messageKey: "graph.sameTime",
		};
	}

	const referenceSpanValue = getReferenceSpanValue({ context: option.context });
	const cubicBezier =
		option.context.keyframe.segmentToNext === "linear"
			? GRAPH_LINEAR_CURVE
			: getNormalizedCubicBezierForScalarSegment({
					leftKey: option.context.keyframe,
					rightKey: option.context.nextKey,
					referenceSpanValue,
				});
	if (!cubicBezier) {
		return {
			reason: "selected-segment-is-flat",
			messageKey: "graph.sameTime",
		};
	}

	return {
		segment: {
			propertyPath: propertySelection.propertyPath,
			keyframeId: propertySelection.keyframeId,
			context: option.context,
			allContexts: option.allContexts,
			cubicBezier,
			referenceSpanValue,
		},
	};
}

export function resolveGraphEditorSelectionState({
	tracks,
	selectedKeyframes,
	preferredComponentKey,
}: {
	tracks: SceneTracks;
	selectedKeyframes: SelectedKeyframeRef[];
	preferredComponentKey?: string | null;
}): GraphEditorSelectionState {
	if (selectedKeyframes.length === 0) {
		return createUnavailableState({
			reason: "no-keyframe-selected",
			messageKey: "graph.selectKeyframe",
		});
	}

	const propertyKeyframes = groupSelectedKeyframesByProperty({
		selectedKeyframes,
	});
	const primaryKeyframe = propertyKeyframes[0]?.keyframes[0];
	if (!primaryKeyframe) {
		return createUnavailableState({
			reason: "no-keyframe-selected",
			messageKey: "graph.selectKeyframe",
		});
	}

	const selectedElement = findElementByKeyframe({
		tracks,
		keyframe: primaryKeyframe,
	});
	if (!selectedElement) {
		return createUnavailableState({
			reason: "selected-element-missing",
			messageKey: "graph.missingKeyframe",
		});
	}

	const spansMultipleElements = propertyKeyframes.some(
		(propertySelection) =>
			propertySelection.trackId !== selectedElement.trackId ||
			propertySelection.elementId !== selectedElement.elementId,
	);
	if (spansMultipleElements) {
		return createUnavailableState({
			reason: "selected-keyframes-span-multiple-elements",
			messageKey: "graph.sameElement",
		});
	}

	const propertySelections = propertyKeyframes.map((propertySelection) =>
		resolvePropertySelection({
			element: selectedElement.element,
			propertyKeyframes: propertySelection,
		}),
	);
	const unavailablePropertySelection = propertySelections.find(
		(propertySelection) => "reason" in propertySelection,
	);
	if (
		unavailablePropertySelection &&
		"reason" in unavailablePropertySelection
	) {
		return createUnavailableState({
			reason: unavailablePropertySelection.reason,
			messageKey: unavailablePropertySelection.messageKey,
		});
	}

	const resolvedPropertySelections = propertySelections.filter(
		(propertySelection): propertySelection is GraphEditorPropertySelection =>
			!("reason" in propertySelection),
	);
	const sharedComponentOptions =
		resolvedPropertySelections[0]?.options.filter((componentOption) =>
			resolvedPropertySelections.every((propertySelection) =>
				propertySelection.options.some(
					(option) => option.key === componentOption.key,
				),
			),
		) ?? [];
	const componentOptions = sharedComponentOptions.map(({ key, labelKey }) => ({
		key,
		labelKey,
	}));
	if (componentOptions.length === 0) {
		return createUnavailableState({
			reason: "selected-properties-have-no-shared-component",
			messageKey: "graph.noSharedChannel",
		});
	}

	// Try each component option in preference order (preferred first, then the rest)
	// and stop at the first key where every property resolves to a valid segment.
	// This single pass both selects the active key and produces the segment list.
	const candidateKeys = [
		...(preferredComponentKey &&
		componentOptions.some((option) => option.key === preferredComponentKey)
			? [preferredComponentKey]
			: []),
		...componentOptions
			.filter((option) => option.key !== preferredComponentKey)
			.map((option) => option.key),
	];

	let activeComponentKey = componentOptions[0].key;
	let segmentResults: ReturnType<typeof resolveSegmentForOption>[] = [];

	for (const candidateKey of candidateKeys) {
		const results = resolvedPropertySelections.map((propertySelection) =>
			resolveSegmentForOption({
				propertySelection,
				componentKey: candidateKey,
			}),
		);
		activeComponentKey = candidateKey;
		segmentResults = results;
		if (results.every((result) => "segment" in result)) {
			break;
		}
	}

	const unavailableSegment = segmentResults.find(
		(result) => !("segment" in result),
	);
	if (unavailableSegment && !("segment" in unavailableSegment)) {
		return createUnavailableState({
			reason: unavailableSegment.reason,
			messageKey: unavailableSegment.messageKey,
			componentOptions,
			activeComponentKey,
		});
	}

	const segments = segmentResults.flatMap((result) =>
		"segment" in result ? [result.segment] : [],
	);
	const primarySegment = segments[0];
	if (!primarySegment) {
		return createUnavailableState({
			reason: "selected-keyframe-missing-on-channel",
			messageKey: "graph.notEditable",
			componentOptions,
			activeComponentKey,
		});
	}

	return {
		status: "ready",
		componentOptions,
		activeComponentKey,
		trackId: selectedElement.trackId,
		elementId: selectedElement.elementId,
		element: selectedElement.element,
		segments,
		cubicBezier: primarySegment.cubicBezier,
	};
}

export function buildGraphEditorCurvePatches({
	context,
	cubicBezier,
	referenceSpanValue,
}: {
	context: ScalarGraphKeyframeContext;
	cubicBezier: NormalizedCubicBezier;
	referenceSpanValue: number;
}): GraphEditorCurvePatch[] | null {
	if (!context.nextKey) {
		return null;
	}

	if (isLinearCurve({ cubicBezier })) {
		return [
			{
				keyframeId: context.keyframe.id,
				patch: {
					segmentToNext: "linear",
					rightHandle: null,
				},
			},
			{
				keyframeId: context.nextKey.id,
				patch: {
					leftHandle: null,
				},
			},
		];
	}

	const handles = getCurveHandlesForNormalizedCubicBezier({
		leftKey: context.keyframe,
		rightKey: context.nextKey,
		cubicBezier,
		referenceSpanValue,
	});
	if (!handles) {
		return null;
	}

	return [
		{
			keyframeId: context.keyframe.id,
			patch: {
				segmentToNext: "bezier",
				rightHandle: handles.rightHandle,
			},
		},
		{
			keyframeId: context.nextKey.id,
			patch: {
				leftHandle: handles.leftHandle,
			},
		},
	];
}

function withoutValueOffset({ keyframeId, patch }: GraphEditorCurvePatch): GraphEditorCurvePatch {
	return {
		keyframeId,
		patch: {
			...patch,
			...(patch.rightHandle && { rightHandle: { ...patch.rightHandle, dv: 0 } }),
			...(patch.leftHandle && { leftHandle: { ...patch.leftHandle, dv: 0 } }),
		},
	};
}

/**
 * Patches for every channel of a segment. Shared-easing channels (fill color) use one curve, but
 * each channel scales its handles by its own value span, so the curve is built per channel. A
 * shared channel that keeps its value over the segment (the blue of a red-to-yellow fill) stays at
 * it: the curve sets only its timing. A single channel's flat segment still takes a shaped curve,
 * scaled by its reference span.
 */
export function buildGraphEditorSegmentPatches({
	segment,
	cubicBezier,
}: {
	segment: Pick<GraphEditorResolvedSegment, "allContexts" | "referenceSpanValue">;
	cubicBezier: NormalizedCubicBezier;
}): (GraphEditorCurvePatch & { context: ScalarGraphKeyframeContext })[] {
	return segment.allContexts.flatMap((context) => {
		const flatOther = segment.allContexts.length > 1 && keepsItsValue(context);
		const patches = buildGraphEditorCurvePatches({
			context,
			cubicBezier,
			referenceSpanValue: flatOther ? 1 : segment.referenceSpanValue,
		}) ?? [];
		return patches.map((patch) => ({ ...(flatOther ? withoutValueOffset(patch) : patch), context }));
	});
}

/** The preview of a curve on a segment: the same patches its commit writes. */
export function applyGraphEditorSegmentPreview({
	animations,
	segment,
	cubicBezier,
}: {
	animations: ElementAnimations | undefined;
	segment: Pick<GraphEditorResolvedSegment, "allContexts" | "referenceSpanValue">;
	cubicBezier: NormalizedCubicBezier;
}): ElementAnimations | undefined {
	return buildGraphEditorSegmentPatches({ segment, cubicBezier }).reduce<ElementAnimations | undefined>(
		(nextAnimations, { context, keyframeId, patch }) =>
			updateScalarKeyframeCurve({
				animations: nextAnimations,
				propertyPath: context.propertyPath,
				componentKey: context.componentKey,
				keyframeId,
				patch,
			}) ?? nextAnimations,
		animations,
	);
}

export interface KeyframeCurveUpdate extends GraphEditorCurvePatch {
	trackId: string;
	elementId: string;
	propertyPath: AnimationPath;
	componentKey: string;
}

interface KeyframeMenuSegment {
	trackId: string;
	elementId: string;
	propertyPath: AnimationPath;
	allContexts: ScalarGraphKeyframeContext[];
	/** The channel that changes over the segment, which shows its curve and scales flat ones. */
	reference: ScalarGraphKeyframeContext;
}

/**
 * The segments a keyframe menu shapes: from each keyframe to the next one, or for a last keyframe
 * from the one before it. A shared-easing setting (a color) is one segment over its channels. Keyframes
 * stacked at one time leave nothing to shape, and each segment is listed once.
 */
function resolveKeyframeMenuSegments({
	tracks,
	keyframes,
}: {
	tracks: SceneTracks;
	keyframes: readonly SelectedKeyframeRef[];
}): KeyframeMenuSegment[] {
	const segments: KeyframeMenuSegment[] = [];
	const listed = new Set<string>();
	for (const ref of keyframes) {
		const found = findElementByKeyframe({ tracks, keyframe: ref });
		const animations = found?.element.animations;
		if (!found || !animations) continue;
		const scalar = getEditableScalarChannels({ animations, propertyPath: ref.propertyPath });
		if (!scalar) continue;
		const contexts = scalar.channels.flatMap(({ componentKey }) => {
			const own = getScalarKeyframeContext({ animations, propertyPath: ref.propertyPath, componentKey, keyframeId: ref.keyframeId });
			const start = own?.nextKey
				? own
				: own?.previousKey
					? getScalarKeyframeContext({ animations, propertyPath: ref.propertyPath, componentKey, keyframeId: own.previousKey.id })
					: null;
			return start?.nextKey && start.nextKey.time !== start.keyframe.time ? [start] : [];
		});
		const groups = scalar.easingMode === "shared" ? (contexts.length > 0 ? [contexts] : []) : contexts.map((context) => [context]);
		for (const allContexts of groups) {
			const key = `${found.trackId}:${found.elementId}:${ref.propertyPath}:${allContexts[0].componentKey}:${allContexts[0].keyframe.id}`;
			if (listed.has(key)) continue;
			listed.add(key);
			segments.push({
				trackId: found.trackId,
				elementId: found.elementId,
				propertyPath: ref.propertyPath,
				allContexts,
				reference: allContexts.find((context) => !keepsItsValue(context)) ?? allContexts[0],
			});
		}
	}
	return segments;
}

/**
 * The curve updates that give the keyframes' segments one preset (`resolveKeyframeMenuSegments`). A
 * hold segment becomes a curve. Settings that are not numbers are left as they are.
 */
export function buildKeyframeCurveUpdates({
	tracks,
	keyframes,
	cubicBezier,
}: {
	tracks: SceneTracks;
	keyframes: readonly SelectedKeyframeRef[];
	cubicBezier: NormalizedCubicBezier;
}): KeyframeCurveUpdate[] {
	return resolveKeyframeMenuSegments({ tracks, keyframes }).flatMap((segment) =>
		buildGraphEditorSegmentPatches({
			segment: { allContexts: segment.allContexts, referenceSpanValue: getReferenceSpanValue({ context: segment.reference }) },
			cubicBezier,
		}).map(({ context, keyframeId, patch }) => ({
			trackId: segment.trackId,
			elementId: segment.elementId,
			propertyPath: segment.propertyPath,
			componentKey: context.componentKey,
			keyframeId,
			patch,
		})),
	);
}

/**
 * The curve the keyframes' segments share, for the menu to mark: null when there is no segment, when
 * they differ, or when one holds its value.
 */
export function getSharedKeyframeCurve({
	tracks,
	keyframes,
}: {
	tracks: SceneTracks;
	keyframes: readonly SelectedKeyframeRef[];
}): NormalizedCubicBezier | null {
	let shared: NormalizedCubicBezier | null = null;
	for (const { reference } of resolveKeyframeMenuSegments({ tracks, keyframes })) {
		if (reference.keyframe.segmentToNext === "step" || !reference.nextKey) return null;
		const curve = reference.keyframe.segmentToNext === "linear"
			? GRAPH_LINEAR_CURVE
			: getNormalizedCubicBezierForScalarSegment({
					leftKey: reference.keyframe,
					rightKey: reference.nextKey,
					referenceSpanValue: getReferenceSpanValue({ context: reference }),
				});
		if (!curve) return null;
		if (shared && shared.some((value, index) => Math.abs(value - curve[index]) > 1e-3)) return null;
		shared = curve;
	}
	return shared;
}

/**
 * The element's animations with each selected segment of a number path bounced (`bounceSegment`), from
 * the segment's first keyframe to its next one. Other segments (a color) are left as they are.
 */
export function bounceSegments({
	element,
	segments,
}: {
	element: TimelineElement;
	segments: readonly Pick<GraphEditorResolvedSegment, "propertyPath" | "context">[];
}): ElementAnimations | undefined {
	let animations = element.animations;
	for (const segment of segments) {
		const target = resolveAnimationTarget({ element, path: segment.propertyPath });
		if (!target) {
			continue;
		}

		const next = bounceSegment({
			animations,
			propertyPath: segment.propertyPath,
			time: segment.context.keyframe.time,
			channelLayout: target.channelLayout,
			coerceValue: target.coerceValue,
		});
		if (next) {
			animations = next;
		}
	}
	return animations;
}
