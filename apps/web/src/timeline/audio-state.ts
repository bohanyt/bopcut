import { hasKeyframesForPath } from "@/animation/keyframe-query";
import { isPathAnimated } from "@/animation/rule-edits";
import { limitsOf } from "@/animation/limits";
import { resolveNumberAtTime } from "@/animation/values";
import { isLeafChannelData } from "@/animation/channel-data";
import { channelActs, getNormalizedScalarValueAtTime, isScalarChannel, normalizeScalarChannel } from "@/animation/interpolation";
import type { ScalarAnimationChannel } from "@/animation/types";
import { hasSpeedRamp } from "@/retime/curve";
import { mutedRampGain } from "@/retime/ramp";
import { TICKS_PER_SECOND, type MediaTime } from "@/wasm";
import { VOLUME_DB_MAX, VOLUME_DB_MIN } from "./audio-constants";
import type { CompoundElement, TimelineElement } from "./types";

const DEFAULT_STEP_SECONDS = 1 / 60;
const audioFadeWindow = Symbol("audioFadeWindow");
const compoundVolumes = Symbol("compoundVolumes");

/**
 * The volume automation of a compound clip that holds a mixer-only clip: its dB (keys, or `base`
 * without) at `offsetTicks` plus the clip's own local time is added to the clip's volume.
 */
export type CompoundVolumeCurve = { offsetTicks: number; base: number; channel: ScalarAnimationChannel };

export type AudioCapableElement = Extract<
	TimelineElement,
	{ type: "audio" | "video" }
> & {
	[audioFadeWindow]?: { offsetTicks: number; duration: MediaTime };
	[compoundVolumes]?: readonly CompoundVolumeCurve[];
};

/**
 * Keeps the original fade window, and the times of the compound volume curves around it, on a
 * mixer-only clip cut by a compound.
 */
export function keepAudioFadeTiming({
	original,
	clipped,
}: {
	original: AudioCapableElement;
	clipped: AudioCapableElement;
}): AudioCapableElement {
	if (clipped === original) return clipped;
	const fadeWindow = original[audioFadeWindow];
	const cut = clipped.startTime - original.startTime;
	const curves = original[compoundVolumes];
	return {
		...clipped,
		[audioFadeWindow]: {
			offsetTicks: (fadeWindow?.offsetTicks ?? 0) + cut,
			duration: fadeWindow?.duration ?? original.duration,
		},
		...(curves && { [compoundVolumes]: curves.map((curve) => ({ ...curve, offsetTicks: curve.offsetTicks + cut })) }),
	};
}

/** How a clip's volume changes over time, to compare: its own keys, and what the compound clips around it add (steady volumes and fade lengths are in its params). */
export const volumeCurvesOf = (element: AudioCapableElement) => ({ own: element.animations?.volume, fade: element[audioFadeWindow], around: element[compoundVolumes] });

/** A mixer-only clip that also takes the volume automation of a compound clip around it. */
export function withCompoundVolume<T extends AudioCapableElement>(element: T, curve: CompoundVolumeCurve): T {
	return { ...element, [compoundVolumes]: [...(element[compoundVolumes] ?? []), curve] };
}

/** The dB the compound clips around a mixer-only clip add at `ticks` of its local time. */
function compoundVolumeDbAt(element: AudioCapableElement, ticks: number): number {
	let db = 0;
	for (const { offsetTicks, base, channel } of element[compoundVolumes] ?? []) {
		db += getNormalizedScalarValueAtTime({ channel, time: Math.max(0, ticks + offsetTicks), fallbackValue: base, limits: limitsOf("volume") });
	}
	return db;
}

export function clampDb(value: number): number {
	if (!Number.isFinite(value)) {
		return 0;
	}

	return Math.min(VOLUME_DB_MAX, Math.max(VOLUME_DB_MIN, value));
}

export function dBToLinear(db: number): number {
	return 10 ** (clampDb(db) / 20);
}

export function getElementVolume({
	element,
}: {
	element: AudioCapableElement;
}): number {
	const value = element.params.volume;
	return typeof value === "number" ? value : 0;
}

export function isElementMuted({
	element,
}: {
	element: AudioCapableElement;
}): boolean {
	return element.params.muted === true;
}

/**
 * A clip nobody hears: muted, or hidden. What is hidden is gone from the preview and the export, its sound too,
 * as with a hidden track (isTrackSilent). `isElementMuted` is only the Mute switch.
 */
export const isElementSilent = ({ element }: { element: AudioCapableElement | CompoundElement }): boolean =>
	element.params.muted === true || ("hidden" in element && element.hidden === true);

/** Fade-in and fade-out lengths (seconds) of an audio-capable clip; 0 when unset. */
export function getElementFades({
	element,
}: {
	element: AudioCapableElement;
}): { fadeIn: number; fadeOut: number } {
	const read = (value: unknown) =>
		typeof value === "number" && Number.isFinite(value) && value > 0
			? value
			: 0;
	return {
		fadeIn: read(element.params.fadeIn),
		fadeOut: read(element.params.fadeOut),
	};
}

/**
 * Linear gain of the clip's fades at `localTime` (seconds from the clip start): rises from 0 over
 * `fadeIn`, falls to 0 over the last `fadeOut` seconds of the clip, 1 in between.
 */
export function fadeGainAt({
	element,
	localTime,
}: {
	element: AudioCapableElement;
	localTime: number;
}): number {
	const { fadeIn, fadeOut } = getElementFades({ element });
	if (!fadeIn && !fadeOut) return 1;
	const fadeWindow = element[audioFadeWindow];
	const duration = (fadeWindow?.duration ?? element.duration) / TICKS_PER_SECOND;
	const fadeTime = localTime + (fadeWindow?.offsetTicks ?? 0) / TICKS_PER_SECOND;
	let gain = 1;
	if (fadeIn > 0) gain *= Math.min(1, Math.max(0, fadeTime / fadeIn));
	if (fadeOut > 0)
		gain *= Math.min(1, Math.max(0, (duration - fadeTime) / fadeOut));
	return gain;
}

/** True when the clip's volume has keyframes (fades alone do not count). */
export function hasVolumeKeyframes({
	element,
}: {
	element: AudioCapableElement;
}): boolean {
	return hasKeyframesForPath({
		animations: element.animations,
		propertyPath: "volume",
	});
}

/** True when the clip's gain changes over time: volume keyframes, fades, a compound's volume keyframes, or a muted speed ramp. */
export function hasAnimatedVolume({
	element,
}: {
	element: AudioCapableElement;
}): boolean {
	const { fadeIn, fadeOut } = getElementFades({ element });
	return (
		fadeIn > 0 ||
		fadeOut > 0 ||
		(element[compoundVolumes]?.length ?? 0) > 0 ||
		(hasSpeedRamp(element.retime) && element.retime.muteRamp === true) ||
		isPathAnimated({
			animations: element.animations,
			propertyPath: "volume",
		})
	);
}

export function resolveEffectiveAudioGain({
	element,
	trackMuted = false,
	localTime,
}: {
	element: AudioCapableElement;
	trackMuted?: boolean;
	localTime: number;
}): number {
	if (trackMuted || isElementSilent({ element })) {
		return 0;
	}

	const ticks = Math.round(localTime * TICKS_PER_SECOND);
	const resolvedDb = resolveNumberAtTime({
		baseValue: getElementVolume({ element }),
		animations: element.animations,
		propertyPath: "volume",
		localTime: ticks,
	});

	// dB add up, and the total is clamped once (as nested compound volumes are).
	return dBToLinear(resolvedDb + compoundVolumeDbAt(element, ticks)) * fadeGainAt({ element, localTime }) * (mutedRampGain(element)?.gainAt(localTime) ?? 1);
}

/**
 * `resolveEffectiveAudioGain` of one clip, for reading at many times: the audio mix reads it for every
 * sample. The volume keys are normalized and sorted once here instead of on every read; the values
 * are the same.
 */
export function createAudioGainResolver({
	element,
	trackMuted = false,
}: {
	element: AudioCapableElement;
	trackMuted?: boolean;
}): (localTime: number) => number {
	if (trackMuted || isElementSilent({ element })) return () => 0;
	const baseValue = getElementVolume({ element });
	// As `resolveNumberAtTime` reads "volume": only a scalar channel with keys or a rule changes the value.
	const data = element.animations?.volume;
	const channel = data && isLeafChannelData(data) && isScalarChannel(data) && channelActs(data)
		? normalizeScalarChannel({ channel: data })
		: undefined;
	const limits = limitsOf("volume");
	const aroundDb = element[compoundVolumes]?.length ? (ticks: number) => compoundVolumeDbAt(element, ticks) : () => 0;
	const ramp = mutedRampGain(element);
	return (localTime) => {
		const ticks = Math.max(0, Math.round(localTime * TICKS_PER_SECOND));
		const resolvedDb = channel
			? getNormalizedScalarValueAtTime({
				channel,
				time: ticks,
				fallbackValue: baseValue,
				limits,
			})
			: baseValue;
		return dBToLinear(resolvedDb + aroundDb(ticks)) * fadeGainAt({ element, localTime }) * (ramp ? ramp.gainAt(localTime) : 1);
	};
}

export function buildWaveformGainSamples({
	element,
	count,
}: {
	element: AudioCapableElement;
	count: number;
}): number[] {
	const durationSeconds = element.duration / TICKS_PER_SECOND;
	const gainAt = createAudioGainResolver({ element });
	return Array.from({ length: count }, (_, i) => gainAt(((i + 0.5) / count) * durationSeconds));
}

export function buildAudioGainAutomation({
	element,
	trackMuted = false,
	fromLocalTime,
	toLocalTime,
	stepSeconds = DEFAULT_STEP_SECONDS,
}: {
	element: AudioCapableElement;
	trackMuted?: boolean;
	fromLocalTime: number;
	toLocalTime: number;
	stepSeconds?: number;
}): Array<{ localTime: number; gain: number }> {
	const startTime = Math.max(0, fromLocalTime);
	const endTime = Math.max(startTime, toLocalTime);
	const safeStep =
		Number.isFinite(stepSeconds) && stepSeconds > 0
			? stepSeconds
			: DEFAULT_STEP_SECONDS;
	const points: Array<{ localTime: number; gain: number }> = [];
	const gainAt = createAudioGainResolver({ element, trackMuted });

	for (let localTime = startTime; localTime < endTime; localTime += safeStep) {
		points.push({ localTime, gain: gainAt(localTime) });
	}
	// Exact points where fades (and a muted speed ramp) start and end, so a fade shorter than a step still lands on time.
	const { fadeIn, fadeOut } = getElementFades({ element });
	const fadeWindow = element[audioFadeWindow];
	const duration = (fadeWindow?.duration ?? element.duration) / TICKS_PER_SECOND;
	const offset = (fadeWindow?.offsetTicks ?? 0) / TICKS_PER_SECOND;
	const fadeEdges = [
		fadeIn > 0 ? fadeIn - offset : undefined,
		fadeOut > 0 ? duration - fadeOut - offset : undefined,
		...(mutedRampGain(element)?.bends ?? []),
	];
	for (const edge of fadeEdges) {
		if (edge !== undefined && edge > startTime && edge < endTime && !points.some((p) => Math.abs(p.localTime - edge) < 1e-6)) {
			points.push({ localTime: edge, gain: gainAt(edge) });
		}
	}
	points.sort((a, b) => a.localTime - b.localTime);

	points.push({ localTime: endTime, gain: gainAt(endTime) });

	return points;
}
