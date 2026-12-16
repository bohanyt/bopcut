"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useCommittedRef } from "@/hooks/use-committed-ref";
import { useResizeObserver } from "@/hooks/use-resize-observer";
import { TIMELINE_AUDIO_WAVEFORM_COLOR } from "./theme";
import {
	buildWaveformSampleBuckets,
	sampleSourceWaveformSummary,
	type SourceWaveformSummary,
} from "@/media/waveform-summary";
import type { RetimeConfig } from "@/timeline";
import type { SourceWord } from "@/media/words";
import { speedCurve } from "@/retime/curve";
import { getBarFractionFromOutputAmplitude } from "@/timeline/audio-display";
import { waveformCache } from "@/services/waveform-cache/service";
import type { MediaFile } from "@/media/media-file";
import { findScrollParent } from "@/utils/browser";
import { cn } from "@/utils/ui";
import { TICKS_PER_SECOND } from "@/wasm/ticks";

const BAR_WIDTH = 1;
const BAR_GAP = 1;
const BAR_STEP = BAR_WIDTH + BAR_GAP;
const WAVEFORM_BURN_COLOR = "rgba(255, 110, 20, 0.9)";
export const WAVEFORM_GAIN_SAMPLE_COUNT = 200;

/** From this zoom on, a take's words are marked on its waveform: a tick at each word's start, and its text where it fits. */
export const WORD_MARKS_MIN_PIXELS_PER_SECOND = 80;
const WORD_TICK_COLOR = "rgba(255, 255, 255, 0.5)";
const WORD_LABEL_COLOR = "rgba(255, 255, 255, 0.9)";
const WORD_LABEL_PX = 10;
const WORD_LABEL_PAD_PX = 3;

export type WordMark = { text: string; x: number; nextX: number };

/** Index of the first word that starts at or after `time` (the words are sorted by start). */
function firstWordFrom(words: SourceWord[], time: number): number {
	let lo = 0;
	let hi = words.length;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (words[mid].start < time) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

/**
 * The word starts a clip shows between two x positions (px from the clip's left edge): each word's
 * text, its x, and the x where the next word starts (or the clip ends), which bounds its label.
 */
export function visibleWordMarks({ words, fromPx, toPx, pixelsPerSecond, sourceStartSec, clipDurationSec, retime }: {
	words: SourceWord[]; fromPx: number; toPx: number; pixelsPerSecond: number;
	sourceStartSec: number; clipDurationSec: number; retime?: RetimeConfig;
}): WordMark[] {
	if (!words.length || pixelsPerSecond <= 0 || toPx <= fromPx) return [];
	const clipEndPx = clipDurationSec * pixelsPerSecond;
	const speed = speedCurve({ retime, trimStart: sourceStartSec, unit: TICKS_PER_SECOND });
	const xOf = (sourceTime: number) => speed.clipAt(sourceTime - sourceStartSec) * pixelsPerSecond;
	const sourceAt = (px: number) => sourceStartSec + speed.sourceAt(Math.max(0, px) / pixelsPerSecond);
	const marks: WordMark[] = [];
	for (let i = firstWordFrom(words, Math.max(sourceStartSec, sourceAt(fromPx))); i < words.length; i++) {
		const x = xOf(words[i].start);
		if (x > toPx || x > clipEndPx) break;
		const nextX = i + 1 < words.length ? Math.min(clipEndPx, xOf(words[i + 1].start)) : clipEndPx;
		marks.push({ text: words[i].text.trim(), x, nextX });
	}
	return marks;
}

// Word lists are replaced, never changed in place: one id per list keeps the redraw check cheap.
const wordListIds = new WeakMap<SourceWord[], number>();
let nextWordListId = 1;
function wordListId(words: SourceWord[]): number {
	let id = wordListIds.get(words);
	if (id === undefined) {
		id = nextWordListId++;
		wordListIds.set(words, id);
	}
	return id;
}

function sampleGainAtClipTime({
	samples,
	clipTimeSec,
	clipDurationSec,
}: {
	samples: number[];
	clipTimeSec: number;
	clipDurationSec: number;
}): number {
	if (samples.length === 0 || clipDurationSec <= 0) {
		return 1;
	}

	const progress = Math.max(0, Math.min(1, clipTimeSec / clipDurationSec));
	const rawIndex = progress * (samples.length - 1);
	const lo = Math.floor(rawIndex);
	const hi = Math.min(samples.length - 1, lo + 1);
	return samples[lo] + (samples[hi] - samples[lo]) * (rawIndex - lo);
}

/**
 * How near the timeline's visible area a clip must come before its waveform is read: reading decodes the
 * whole source, so clips far off screen (a long project, many takes) wait until they are scrolled to.
 */
export const WAVEFORM_NEAR_MARGIN = "50% 100%";

interface AudioWaveformProps {
	sourceKey: string;
	sourceFile?: MediaFile;
	/** The audio track of `sourceFile` to draw (see audioTrackOf). */
	audioTrack?: number;
	audioUrl?: string;
	audioBuffer?: AudioBuffer;
	gainSamples?: number[];
	pixelsPerSecond: number;
	timelineLeft: number;
	clipDurationSec: number;
	retime?: RetimeConfig;
	sourceStartSec: number;
	color?: string;
	burnColor?: string;
	className?: string;
	/** The spoken words of the source (source seconds): marked on the waveform when zoomed in. */
	words?: SourceWord[];
}

export function AudioWaveform({
	sourceKey,
	sourceFile,
	audioTrack,
	audioUrl,
	audioBuffer,
	gainSamples,
	pixelsPerSecond,
	timelineLeft,
	clipDurationSec,
	retime,
	sourceStartSec,
	color = TIMELINE_AUDIO_WAVEFORM_COLOR,
	burnColor = WAVEFORM_BURN_COLOR,
	className = "",
	words,
}: AudioWaveformProps) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const containerRef = useRef<HTMLDivElement>(null);
	const summaryRef = useRef<SourceWaveformSummary | null>(null);
	const waveformConfigRef = useCommittedRef({
		gainSamples,
		pixelsPerSecond,
		clipDurationSec,
		retime,
		sourceStartSec,
		color,
		burnColor,
		words,
	});
	const scrollParentRef = useRef<HTMLElement | null>(null);
	const heightRef = useRef<number>(0);
	const lastRenderSignatureRef = useRef<string | null>(null);
	// Once on screen or near it, the clip keeps its waveform (the summary stays cached).
	const [near, setNear] = useState(false);

	const clearCanvas = useCallback(() => {
		const canvas = canvasRef.current;
		if (!canvas || lastRenderSignatureRef.current === null) {
			return;
		}

		canvas.width = 1;
		canvas.height = 1;
		lastRenderSignatureRef.current = null;
	}, []);

	const drawVisible = useCallback(() => {
		const container = containerRef.current;
		const canvas = canvasRef.current;
		const summary = summaryRef.current;
		const height = heightRef.current;

		if (!container || !canvas || !summary || height <= 0) {
			clearCanvas();
			return;
		}

		const containerRect = container.getBoundingClientRect();
		const elementWidth = containerRect.width;
		if (elementWidth <= 0) {
			clearCanvas();
			return;
		}

		const scrollParent = scrollParentRef.current;

		let clipLeft: number;
		let clipRight: number;

		if (scrollParent) {
			const parentRect = scrollParent.getBoundingClientRect();
			if (
				parentRect.top >= containerRect.bottom ||
				parentRect.bottom <= containerRect.top
			) {
				clearCanvas();
				return;
			}
			clipLeft = Math.max(0, parentRect.left - containerRect.left);
			clipRight = Math.min(elementWidth, parentRect.right - containerRect.left);
		} else {
			clipLeft = Math.max(0, -containerRect.left);
			clipRight = Math.min(
				elementWidth,
				window.innerWidth - containerRect.left,
			);
		}

		const visibleWidth = clipRight - clipLeft;
		if (visibleWidth <= 0) {
			clearCanvas();
			return;
		}

		const {
			gainSamples: gainSamplesValue,
			pixelsPerSecond: pixelsPerSecondValue,
			clipDurationSec: clipDurationSecValue,
			retime: retimeValue,
			sourceStartSec: sourceStartSecValue,
			color: colorValue,
			burnColor: burnColorValue,
			words: wordsValue,
		} = waveformConfigRef.current;
		const markedWords = wordsValue?.length && pixelsPerSecondValue >= WORD_MARKS_MIN_PIXELS_PER_SECOND ? wordsValue : null;
		const dpr = window.devicePixelRatio || 1;
		const canvasW = Math.max(1, Math.ceil(visibleWidth * dpr));
		const canvasH = Math.max(1, Math.round(height * dpr));
		const barCount = Math.max(1, Math.floor(visibleWidth / BAR_STEP));
		const renderSignature = JSON.stringify({
			elementWidth,
			clipLeft,
			clipRight,
			visibleWidth,
			canvasW,
			canvasH,
			barCount,
			dpr,
			clipDurationSec: clipDurationSecValue,
			sourceStartSec: sourceStartSecValue,
			pixelsPerSecond: pixelsPerSecondValue,
			retime: retimeValue ?? null,
			summarySourceKey: summary.sourceKey,
			summarySampleRate: summary.sampleRate,
			summaryTotalSamples: summary.totalSamples,
			summaryBucketSize: summary.bucketSize,
			gainSamples: gainSamplesValue ?? null,
			color: colorValue,
			burnColor: burnColorValue,
			words: markedWords ? wordListId(markedWords) : null,
		});
		if (lastRenderSignatureRef.current === renderSignature) {
			return;
		}
		lastRenderSignatureRef.current = renderSignature;

		canvas.width = canvasW;
		canvas.height = canvasH;
		canvas.style.width = `${visibleWidth}px`;
		canvas.style.height = `${height}px`;
		canvas.style.left = `${clipLeft}px`;

		const backingScaleX = dpr;
		const backingScaleY = canvasH / height;

		const sampleBuckets = buildWaveformSampleBuckets({
			clipLeftPx: clipLeft,
			clipRightPx: clipRight,
			barCount,
			pixelsPerSecond: pixelsPerSecondValue,
			clipDurationSec: clipDurationSecValue,
			sourceStartSec: sourceStartSecValue,
			retime: retimeValue,
			sampleRate: summary.sampleRate,
			maxSampleExclusive: summary.totalSamples,
			barStepPx: BAR_STEP,
		});
		const amplitudes = sampleSourceWaveformSummary({
			summary,
			buckets: sampleBuckets,
		});

		const ctx = canvas.getContext("2d");
		if (!ctx) {
			return;
		}

		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.clearRect(0, 0, canvasW, canvasH);

		const clipBottom = canvasH;

		for (let i = 0; i < barCount; i++) {
			const barCenterPx = clipLeft + i * BAR_STEP + BAR_WIDTH * 0.5;
			const clipCenterSec = Math.max(
				0,
				Math.min(clipDurationSecValue, barCenterPx / pixelsPerSecondValue),
			);
			const gain =
				gainSamplesValue != null
					? sampleGainAtClipTime({
							samples: gainSamplesValue,
							clipTimeSec: clipCenterSec,
							clipDurationSec: clipDurationSecValue,
						})
					: 1;
			const amplitude = Math.max(0, amplitudes[i] ?? 0);
			const outputAmplitude = amplitude * Math.max(0, gain);
			const fraction = getBarFractionFromOutputAmplitude({ outputAmplitude });
			const barH = fraction > 0 ? Math.max(1, fraction * height) : 0;
			if (barH <= 0) {
				continue;
			}

			const barLeft = i * BAR_STEP;
			const barRight = barLeft + BAR_WIDTH;
			const deviceLeft = Math.round(barLeft * backingScaleX);
			const deviceRight = Math.max(
				deviceLeft + 1,
				Math.round(barRight * backingScaleX),
			);
			const deviceTop = Math.round((height - barH) * backingScaleY);
			const deviceHeight = Math.max(1, clipBottom - deviceTop);

			ctx.fillStyle = colorValue;
			ctx.fillRect(
				deviceLeft,
				deviceTop,
				deviceRight - deviceLeft,
				deviceHeight,
			);

			if (outputAmplitude > 1) {
				const burnHeight = Math.max(1, Math.round(BAR_WIDTH * backingScaleY));
				ctx.fillStyle = burnColorValue;
				ctx.fillRect(
					deviceLeft,
					deviceTop,
					deviceRight - deviceLeft,
					burnHeight,
				);
			}
		}

		if (markedWords) {
			const marks = visibleWordMarks({
				words: markedWords,
				fromPx: clipLeft,
				toPx: clipRight,
				pixelsPerSecond: pixelsPerSecondValue,
				sourceStartSec: sourceStartSecValue,
				clipDurationSec: clipDurationSecValue,
				retime: retimeValue,
			});
			const tickWidth = Math.max(1, Math.round(backingScaleX));
			ctx.font = `500 ${Math.round(WORD_LABEL_PX * backingScaleY)}px ui-sans-serif, system-ui, sans-serif`;
			ctx.textBaseline = "top";
			ctx.shadowColor = "rgba(0, 0, 0, 0.8)";
			for (const mark of marks) {
				const x = Math.round((mark.x - clipLeft) * backingScaleX);
				ctx.shadowBlur = 0;
				ctx.fillStyle = WORD_TICK_COLOR;
				ctx.fillRect(x, 0, tickWidth, canvasH);
				const room = (mark.nextX - mark.x - WORD_LABEL_PAD_PX * 2) * backingScaleX;
				if (!mark.text || room <= 0 || ctx.measureText(mark.text).width > room) continue;
				ctx.shadowBlur = 2 * backingScaleX;
				ctx.fillStyle = WORD_LABEL_COLOR;
				ctx.fillText(mark.text, x + WORD_LABEL_PAD_PX * backingScaleX, Math.round(backingScaleY));
			}
			ctx.shadowBlur = 0;
		}
	}, [clearCanvas, waveformConfigRef]);

	useEffect(() => {
		if (near) return;
		const container = containerRef.current;
		const root = container && findScrollParent({ element: container });
		if (!container || !root || typeof IntersectionObserver === "undefined") {
			setNear(true);
			return;
		}
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) setNear(true);
			},
			{ root, rootMargin: WAVEFORM_NEAR_MARGIN },
		);
		observer.observe(container);
		return () => observer.disconnect();
	}, [near]);

	useEffect(() => {
		if (!near) return;
		let isCancelled = false;
		summaryRef.current = null;
		clearCanvas();

		void waveformCache
			.getSourceSummary({
				sourceKey,
				audioBuffer,
				sourceFile,
				audioUrl,
				audioTrack,
			})
			.then((summary) => {
				if (isCancelled) {
					return;
				}
				summaryRef.current = summary;
				drawVisible();
			})
			.catch(() => {
				// Waveform loading failed (e.g. corrupt file, unsupported format).
				// Fail silently — a missing waveform is preferable to an error state.
				if (!isCancelled) {
					clearCanvas();
				}
			});

		return () => {
			isCancelled = true;
		};
	}, [audioBuffer, audioTrack, audioUrl, clearCanvas, drawVisible, near, sourceFile, sourceKey]);

	useLayoutEffect(() => {
		drawVisible();
	}, [
		drawVisible,
		gainSamples,
		pixelsPerSecond,
		timelineLeft,
		clipDurationSec,
		retime,
		sourceStartSec,
		color,
		burnColor,
		words,
	]);

	useEffect(() => {
		const container = containerRef.current;
		if (!container) {
			return;
		}

		scrollParentRef.current = findScrollParent({ element: container });
		const scrollParent = scrollParentRef.current;
		if (!scrollParent) {
			return;
		}

		let frame: number | null = null;
		const scheduleDraw = () => {
			if (frame !== null) return;
			frame = requestAnimationFrame(() => {
				frame = null;
				drawVisible();
			});
		};
		const viewportResize = new ResizeObserver(scheduleDraw);
		viewportResize.observe(scrollParent);
		const visibility = new IntersectionObserver(
			([entry]) => {
				if (entry.isIntersecting) scheduleDraw();
			},
			{ root: scrollParent, threshold: [0, Number.EPSILON] },
		);
		visibility.observe(container);
		scrollParent.addEventListener("scroll", scheduleDraw, { passive: true });
		return () => {
			scrollParent.removeEventListener("scroll", scheduleDraw);
			viewportResize.disconnect();
			visibility.disconnect();
			if (frame !== null) cancelAnimationFrame(frame);
		};
	}, [drawVisible]);

	const onResize = useCallback(
		(entry: ResizeObserverEntry) => {
			heightRef.current = entry.contentRect.height;
			drawVisible();
		},
		[drawVisible],
	);

	useResizeObserver({ ref: containerRef, onResize });

	return (
		<div ref={containerRef} className={cn("relative size-full", className)}>
			<canvas ref={canvasRef} width={1} height={1} className="absolute bottom-0" />
		</div>
	);
}
