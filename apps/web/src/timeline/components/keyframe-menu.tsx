"use client";

import { HugeiconsIcon } from "@hugeicons/react";
import { Chart03Icon, Delete02Icon, Target02Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { clipLabel, pieceAt } from "@/attach/targets";
import { ContextMenuItem, ContextMenuLabel, ContextMenuSeparator } from "@/components/ui/context-menu";
import { openRules, ruledProperty } from "@/components/editor/panels/properties/rules/open-rules";
import { RuleSign } from "@/components/editor/panels/properties/rules/rule-sign";
import { useEditor } from "@/editor/use-editor";
import { useIsMobile } from "@/hooks/use-mobile";
import { useI18n } from "@/i18n/provider";
import { getBezierPoint } from "@/animation/bezier";
import type { NormalizedCubicBezier, SelectedKeyframeRef } from "@/animation/types";
import { ownKeyframes, selectClips } from "../follow-toast";
import { BUILTIN_PRESETS, KEYFRAME_MENU_PRESET_IDS, PRESET_MATCH_TOLERANCE } from "./graph-editor/easing-presets";
import { buildKeyframeCurveUpdates, getSharedKeyframeCurve } from "./graph-editor/session";
import { useGraphEditorOpen } from "./graph-editor/use-controller";

const MENU_PRESETS = KEYFRAME_MENU_PRESET_IDS.flatMap((id) => BUILTIN_PRESETS.filter((preset) => preset.id === id));

/**
 * The menu of a right-clicked keyframe mark: a curve for the motion from each keyframe to the next one
 * (from the one before, for a last keyframe), the graph editor, and Delete.
 */
export function KeyframeMenuItems({
	keyframes: all,
	onFocusElsewhere,
}: {
	keyframes: SelectedKeyframeRef[];
	/** The menu is closing to open something that takes the focus: the graph editor, a panel. */
	onFocusElsewhere: () => void;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const tracks = useEditor((current) => current.scenes.getActiveScene().tracks);
	const phone = useIsMobile();
	const [clip] = all.length > 0 ? editor.timeline.getElementsWithTracks({ elements: [all[0]] }) : [];
	// Those of a property that follows another clip are changed there.
	const { own, held } = clip ? ownKeyframes(clip.element, all) : { own: all, held: undefined };
	const keyframes = own.length > 0 || !held ? own : all;
	const ruled = ruledProperty(clip?.element, keyframes);
	const current = getSharedKeyframeCurve({ tracks, keyframes });
	const canShape = buildKeyframeCurveUpdates({ tracks, keyframes, cubicBezier: [0, 0, 1, 1] }).length > 0;
	const isCurrent = (value: NormalizedCubicBezier) =>
		current !== null && value.every((part, index) => Math.abs(part - current[index]) < PRESET_MATCH_TOLERANCE);

	const rules = clip && ruled && (
		<ContextMenuItem
			icon={<RuleSign kind="sway" />}
			onClick={(event) => {
				event.stopPropagation();
				onFocusElsewhere();
				// After the menu has closed, so the panel can take the focus.
				setTimeout(() => openRules({ editor, trackId: clip.track.id, element: clip.element, path: ruled, phone }), 0);
			}}
		>
			{t("rules.menu")}
		</ContextMenuItem>
	);
	if (held && own.length === 0) {
		const followed = pieceAt(held.to, tracks, editor.playback.getCurrentTime());
		const name = followed ? clipLabel(followed) : "";
		return (
			<>
				<ContextMenuLabel className="text-muted-foreground max-w-60 text-xs font-medium whitespace-normal">{t("follow.changeThere", { name })}</ContextMenuLabel>
				{followed && (
					<ContextMenuItem
						icon={<HugeiconsIcon icon={Target02Icon} />}
						onClick={(event) => {
							event.stopPropagation();
							selectClips(editor, [followed.id]);
						}}
					>
						{t("follow.select", { name })}
					</ContextMenuItem>
				)}
				{rules}
			</>
		);
	}

	return (
		<>
			<ContextMenuLabel className="text-muted-foreground text-xs font-medium">
				{t(canShape ? "keyframeMenu.curve" : "keyframeMenu.noCurve")}
			</ContextMenuLabel>
			{MENU_PRESETS.map((preset) => (
				<ContextMenuItem
					key={preset.id}
					icon={<CurveGlyph value={preset.value} />}
					disabled={!canShape}
					data-curve-preset={preset.id}
					onClick={(event) => {
						event.stopPropagation();
						editor.timeline.updateKeyframeCurves({
							keyframes: buildKeyframeCurveUpdates({
								tracks: editor.scenes.getActiveScene().tracks,
								keyframes,
								cubicBezier: preset.value,
							}),
						});
					}}
				>
					{t(preset.labelKey)}
					{isCurrent(preset.value) && (
						<HugeiconsIcon icon={Tick02Icon} className="text-primary! ml-auto" aria-label={t("keyframeMenu.current")} />
					)}
				</ContextMenuItem>
			))}
			<ContextMenuSeparator />
			<ContextMenuItem
				icon={<HugeiconsIcon icon={Chart03Icon} />}
				onClick={(event) => {
					event.stopPropagation();
					onFocusElsewhere();
					// After the menu has closed, or closing it would close the editor too.
					setTimeout(() => useGraphEditorOpen.setState({ open: true }), 0);
				}}
			>
				{t("graph.open")}
			</ContextMenuItem>
			{rules}
			<ContextMenuItem
				icon={<HugeiconsIcon icon={Delete02Icon} />}
				variant="destructive"
				onClick={(event) => {
					event.stopPropagation();
					editor.timeline.removeKeyframes({ keyframes, clearSelection: true });
				}}
			>
				{t("keyframeMenu.delete", { count: keyframes.length })}
			</ContextMenuItem>
		</>
	);
}

const GLYPH_SIZE = 14;
const GLYPH_SEGMENTS = 16;

/** A curve's shape at icon size: time runs right, the value up (a pop overshoots the top). */
function CurveGlyph({ value }: { value: NormalizedCubicBezier }) {
	const inset = 2;
	const span = GLYPH_SIZE - inset * 2;
	const points: string[] = [];
	for (let step = 0; step <= GLYPH_SEGMENTS; step++) {
		const progress = step / GLYPH_SEGMENTS;
		const x = getBezierPoint({ progress, p0: 0, p1: value[0], p2: value[2], p3: 1 });
		const y = getBezierPoint({ progress, p0: 0, p1: value[1], p2: value[3], p3: 1 });
		points.push(`${(inset + x * span).toFixed(2)},${(inset + (1 - y) * span).toFixed(2)}`);
	}
	return (
		<svg width={GLYPH_SIZE} height={GLYPH_SIZE} viewBox={`0 0 ${GLYPH_SIZE} ${GLYPH_SIZE}`} aria-hidden="true" overflow="visible">
			<path d={`M${points.join("L")}`} fill="none" className="stroke-current" strokeWidth={1.5} strokeLinecap="round" />
		</svg>
	);
}
