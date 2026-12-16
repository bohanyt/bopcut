"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { HugeiconsIcon } from "@hugeicons/react";
import { Add01Icon, DashboardSpeed02Icon, Delete02Icon, SearchAddIcon, SearchMinusIcon } from "@hugeicons/core-free-icons";
import { Section, SectionContent, SectionField, SectionFields, SectionHeader, SectionTitle } from "@/components/section";
import { Button } from "@/components/ui/button";
import { IconTooltip } from "@/components/ui/icon-tooltip";
import { NumberField } from "@/components/ui/number-field";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { usePropertyDraft } from "@/components/editor/panels/properties/hooks/use-property-draft";
import { useEditor } from "@/editor/use-editor";
import { useI18n } from "@/i18n/provider";
import type { StaticMessageKey } from "@/i18n/translate";
import { DEFAULT_SPEED_EASING, hasSpeedRamp } from "@/retime/curve";
import { DEFAULT_RETIME_RATE, MAX_RETIME_RATE, MIN_RETIME_RATE } from "@/retime/rate";
import {
	addSpeedPoint, changeSpeedPoint, normalizeRetime, playedSource, RAMP_PRESETS, rampPreset, removeSpeedPoint, SPEED_EASINGS, withoutRamp, type RampPreset,
} from "@/retime/ramp";
import type { AudioElement, RetimeConfig, SceneTracks, SpeedEasing, SpeedPoint, VideoElement } from "@/timeline/types";
import { formatNumberForDisplay } from "@/utils/math";
import { TICKS_PER_SECOND } from "@/wasm/ticks";
import { commitRetime } from "./commit-retime";
import { parseSpeedInput, rateToDisplay, SPEED_SCRUB_RANGES } from "./speed-input";
import { SpeedRampGraph } from "./speed-ramp-graph";
import {
	canZoomIn, playedPoints, playheadSource, pointAt, pointsInView, RAMP_WIDTH, rampFocus, rampPath, secondsIntoClip, viewOn, zoomView, type RampView,
} from "./speed-ramp-view";

const PRESET_LABELS: Record<RampPreset, StaticMessageKey> = {
	slowIn: "properties.rampSlowIn",
	slowOut: "properties.rampSlowOut",
	fastMiddle: "properties.rampFastMiddle",
	slowMoment: "properties.rampSlowMoment",
};
const EASING_LABELS: Record<SpeedEasing, StaticMessageKey> = {
	smooth: "properties.rampEasingSmooth",
	linear: "properties.rampEasingLinear",
	hold: "properties.rampEasingHold",
};
const TILE_HEIGHT = 400;
/** Each preset drawn as the ramp it makes on a clip of four seconds. */
const PRESET_PATHS = Object.fromEntries(RAMP_PRESETS.map((preset) => {
	const clip = { trimStart: 0, duration: 4 * TICKS_PER_SECOND };
	return [preset, rampPath({ clip: { ...clip, retime: rampPreset({ clip, preset }) }, view: playedSource(clip), height: TILE_HEIGHT })];
})) as Record<RampPreset, string>;

/** The clip as preview shows it, so a typed speed moves the curve too. */
function previewClip(tracks: SceneTracks | null, id: string): AudioElement | VideoElement | null {
	for (const track of tracks ? [tracks.main, ...tracks.overlay, ...tracks.audio] : []) {
		for (const element of track.elements) if (element.id === id) return element.type === "video" || element.type === "audio" ? element : null;
	}
	return null;
}

/**
 * A clip's speed ramp: ready-made ones to start from and, once it has one, the curve with its points, the
 * picked point's speed and its way to the next one. A change keeps the same part of the media, so the clip
 * gets longer or shorter; one with no room is refused, as a speed is.
 */
export function SpeedRampSection({ element, trackId }: { element: AudioElement | VideoElement; trackId: string }) {
	const { t } = useI18n();
	const editor = useEditor();
	const muteId = useId();
	const live = useEditor(useCallback((e) => previewClip(e.timeline.getPreviewTracks(), element.id) ?? element, [element]));
	// The ramp under the pointer: it stays there even where the timeline has no room to show it.
	const [dragged, setDragged] = useState<RetimeConfig | null>(null);
	const clip = useMemo(() => ({ startTime: live.startTime, trimStart: live.trimStart, duration: live.duration, retime: dragged ?? live.retime }), [live, dragged]);
	// A drag keeps the edges it began with.
	const played = dragged ? element : live;
	const whole = useMemo(() => playedSource(played), [played]);
	const [picked, setPicked] = useState(0);
	const fieldsRef = useRef<HTMLDivElement>(null);
	const refocus = useRef(false);

	const ramped = hasSpeedRamp(element.retime);
	const points = clip.retime?.points ?? [];
	// Closer than the whole clip, or null. It opens on the part that changes speed, and edits leave it there.
	const [zoom, setZoom] = useState<RampView | null>(null);
	const [opened, setOpened] = useState(false);
	if (ramped !== opened) {
		setOpened(ramped);
		setZoom(rampFocus(points, whole));
	}
	const view = useMemo(() => viewOn(zoom, whole), [zoom, whole]);
	const shown = pointsInView(points, whole, view);
	const outside = points.length - playedPoints(points, whole).length;
	// Undo, a preset or a split can take the picked point away.
	const selected = shown.some(({ index }) => index === picked) ? picked : (shown[0]?.index ?? null);

	// Delete on a point goes on to the next one, so a second Delete does not reach the clip.
	useEffect(() => {
		if (!refocus.current) return;
		refocus.current = false;
		fieldsRef.current?.querySelector<HTMLElement>(`[data-ramp-point="${selected}"]`)?.focus({ preventScroll: true });
	});

	const ref = { trackId, elementId: element.id };
	const saved = () => {
		const found = editor.timeline.getElementsWithTracks({ elements: [ref] })[0]?.element;
		return found?.type === "video" || found?.type === "audio" ? found : element;
	};
	const commit = (retime: RetimeConfig) => commitRetime({ editor, clip: ref, retime, t });
	const preview = (retime: RetimeConfig) => editor.timeline.previewElementRetime({ ...ref, retime });
	const playhead = () => playheadSource(saved(), editor.playback.getCurrentTime());

	const addPoint = (time: number) => {
		const current = saved();
		const known = pointAt(current.retime?.points ?? [], time);
		if (known !== null) {
			setPicked(known);
			if (time < view.from || time > view.to) setZoom(null);
			return;
		}
		const added = addSpeedPoint({ clip: current, time });
		if (!added) toast.info(t("properties.rampNoRoom"));
		else if (commit(added.retime)) {
			setPicked(added.index);
			if (time < view.from || time > view.to) setZoom(null);
		}
	};
	const applyPreset = (preset: RampPreset) => {
		const current = saved();
		const retime = rampPreset({ clip: current, preset, time: playhead() ?? undefined });
		if (!commit(retime)) return;
		setPicked(0);
		setZoom(rampFocus(retime.points ?? [], playedSource(current)));
	};
	const zoomBy = (factor: number) => {
		const center = shown.find(({ index }) => index === selected)?.point.time ?? (view.from + view.to) / 2;
		setZoom(zoomView({ view, played: whole, center, factor }));
	};
	const seconds = (value: number) => formatNumberForDisplay({ value, maxFractionDigits: 2 });
	const length = seconds(live.duration / TICKS_PER_SECOND);
	const removePoint = (index: number) => {
		const { retime } = saved();
		if (!retime || !commit(removeSpeedPoint({ retime, index }))) return false;
		setPicked(Math.max(0, index - 1));
		return true;
	};

	return (
		<Section collapsible sectionKey={`${element.id}:speed-ramp`} defaultOpen={element.type === "video" || ramped}>
			<SectionHeader>
				<SectionTitle>{t("properties.speedRamp")}</SectionTitle>
			</SectionHeader>
			<SectionContent>
				<SectionFields>
					<div role="group" aria-label={t("properties.rampPresets")} className="grid grid-cols-2 gap-2">
						{RAMP_PRESETS.map((preset) => (
							<Button
								key={preset}
								variant="outline"
								className="h-auto flex-col items-start justify-start gap-1.5 p-2 text-left text-xs font-normal whitespace-normal"
								title={preset === "fastMiddle" ? undefined : t("properties.rampAtPlayhead")}
								data-ramp-preset={preset}
								onClick={() => applyPreset(preset)}
							>
								<svg viewBox={`0 0 ${RAMP_WIDTH} ${TILE_HEIGHT}`} preserveAspectRatio="none" className="h-6! w-full! overflow-visible" aria-hidden>
									<path d={PRESET_PATHS[preset]} fill="none" className="stroke-primary" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
								</svg>
								<span className="leading-tight">{t(PRESET_LABELS[preset])}</span>
							</Button>
						))}
					</div>
					{ramped && (
						<div ref={fieldsRef} className="flex flex-col gap-2">
							<SpeedRampGraph
								clip={clip}
								saved={saved}
								view={view}
								shown={shown}
								selected={selected}
								onSelect={setPicked}
								onDrag={(retime) => {
									setDragged(retime);
									preview(retime);
								}}
								onDrop={(retime) => {
									commit(retime);
									setDragged(null);
								}}
								onCancel={() => setDragged(null)}
								onChange={commit}
								onAdd={addPoint}
								onRemove={(index) => {
									refocus.current = removePoint(index);
								}}
							/>
							<div className="flex items-center gap-1">
								<p className="text-muted-foreground min-w-0 flex-1 text-xs" data-ramp-length="">
									{view === whole ? t("properties.rampLength", { seconds: length }) : t("properties.rampZoomed", {
										from: seconds(secondsIntoClip(clip, view.from)), to: seconds(secondsIntoClip(clip, view.to)), seconds: length,
									})}
									{outside > 0 && ` · ${t("properties.rampOutside", { count: outside })}`}
								</p>
								<IconTooltip label={t("properties.rampZoomOut")}>
									<Button variant="ghost" size="icon" aria-label={t("properties.rampZoomOut")} disabled={view === whole} onClick={() => zoomBy(0.5)}>
										<HugeiconsIcon icon={SearchMinusIcon} />
									</Button>
								</IconTooltip>
								<IconTooltip label={t("properties.rampZoomIn")}>
									<Button variant="ghost" size="icon" aria-label={t("properties.rampZoomIn")} disabled={!canZoomIn(view)} onClick={() => zoomBy(2)}>
										<HugeiconsIcon icon={SearchAddIcon} />
									</Button>
								</IconTooltip>
							</div>
						</div>
					)}
					<Button
						variant="outline"
						size="sm"
						className="w-full"
						onClick={() => {
							const time = playhead();
							if (time === null) toast.info(t("timeline.slowDownNoClip"));
							else addPoint(time);
						}}
					>
						<HugeiconsIcon icon={Add01Icon} />
						{t("properties.rampAddPoint")}
					</Button>
					{ramped && selected !== null && points[selected] && (
						<PointFields
							key={selected}
							index={selected}
							point={points[selected]}
							count={points.length}
							onPreview={(change) => {
								const { retime } = saved();
								if (retime) preview(changeSpeedPoint({ retime, index: selected, change }));
							}}
							onCommit={(change) => {
								const { retime } = saved();
								if (retime) commit(changeSpeedPoint({ retime, index: selected, change }));
							}}
							onRemove={() => removePoint(selected)}
						/>
					)}
					{ramped && (
						<>
							<div className="flex items-center justify-between gap-2">
								<label htmlFor={muteId} className="text-sm">{t("properties.rampMute")}</label>
								<Switch
									id={muteId}
									checked={clip.retime?.muteRamp === true}
									onCheckedChange={(checked) => {
										const { retime } = saved();
										if (retime) commit(normalizeRetime({ ...retime, muteRamp: checked }));
									}}
								/>
							</div>
							<Button
								variant="outline"
								size="sm"
								className="w-full"
								data-ramp-remove=""
								onClick={() => {
									const { retime } = saved();
									if (retime) commit(withoutRamp(retime));
								}}
							>
								{t("properties.rampRemove")}
							</Button>
						</>
					)}
				</SectionFields>
			</SectionContent>
		</Section>
	);
}

/** The picked point: its speed, typed or dragged, and how the speed goes on to the next point. */
function PointFields({ index, point, count, onPreview, onCommit, onRemove }: {
	index: number;
	point: SpeedPoint;
	count: number;
	onPreview: (change: Partial<SpeedPoint>) => void;
	onCommit: (change: Partial<SpeedPoint>) => void;
	onRemove: () => void;
}) {
	const { t } = useI18n();
	const editor = useEditor();
	const draft = usePropertyDraft({
		displayValue: rateToDisplay({ rate: point.rate }),
		parse: (input) => parseSpeedInput({ input }),
		onPreview: (rate) => onPreview({ rate }),
		onCommit: (rate) => onCommit({ rate }),
		onInvalid: () => editor.timeline.discardPreview(),
	});
	const easing = point.easing ?? DEFAULT_SPEED_EASING;
	return (
		<>
			<SectionField label={t("properties.rampPointOf", { number: index + 1, count })}>
				<div className="flex items-center gap-2">
					<div className="min-w-0 flex-1">
						<NumberField
							icon={<HugeiconsIcon icon={DashboardSpeed02Icon} />}
							aria-label={t("properties.rampPointSpeed")}
							value={draft.displayValue}
							suffix="x"
							scrubRanges={SPEED_SCRUB_RANGES}
							scrubClamp={{ min: MIN_RETIME_RATE, max: MAX_RETIME_RATE }}
							onFocus={draft.onFocus}
							onChange={draft.onChange}
							onBlur={draft.onBlur}
							onKeyDown={draft.onKeyDown}
							onScrub={draft.scrubTo}
							onScrubEnd={draft.commitScrub}
							onScrubCancel={draft.cancelScrub}
							beginScrubGesture={editor.timeline.beginPreviewGesture}
							onReset={() => onCommit({ rate: DEFAULT_RETIME_RATE })}
							isDefault={point.rate === DEFAULT_RETIME_RATE}
						/>
					</div>
					<IconTooltip label={t("properties.rampRemovePoint")}>
						<Button variant="ghost" size="icon" aria-label={t("properties.rampRemovePoint")} onClick={onRemove}>
							<HugeiconsIcon icon={Delete02Icon} />
						</Button>
					</IconTooltip>
				</div>
			</SectionField>
			{/* The last point has no next one to go to. */}
			{index + 1 < count && (
				<SectionField label={t("properties.rampEasing")}>
					<ToggleGroup
						type="single"
						variant="outline"
						size="sm"
						className="w-full"
						aria-label={t("properties.rampEasing")}
						value={easing}
						onValueChange={(next) => {
							const chosen = SPEED_EASINGS.find((option) => option === next);
							if (chosen && chosen !== easing) onCommit({ easing: chosen });
						}}
					>
						{SPEED_EASINGS.map((option) => (
							<ToggleGroupItem key={option} value={option} className="flex-1 pointer-coarse:h-9" data-ramp-easing={option}>
								{t(EASING_LABELS[option])}
							</ToggleGroupItem>
						))}
					</ToggleGroup>
				</SectionField>
			)}
		</>
	);
}
