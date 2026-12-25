// The parts of the timeline review (review-timeline.ts) that need no server: where clips and text land on
// the canvas, which sounds are heard, and words cut at an edit. The editor runs them too, before an export
// (export/check-before-export.ts); the server's review adds its own text measuring and the slower checks.
import { getChannelsFromData } from "@/animation/channel-data";
import { presetLayerAt, readPresetSettings } from "@/animation/presets";
import { resolveOpacityAtTime } from "@/animation/values";
import { collectAudibleCandidates } from "@/media/audio";
import { SUPPORTS_AUDIO } from "@/media/media-utils";
import type { MediaType } from "@/media/types";
import { parseSourceWords } from "@/media/words";
import { getElementBounds, shownTransform, type ElementBounds } from "@/preview/element-bounds";
import { readOpacityFromParams } from "@/rendering";
import { clipSpeed } from "@/retime/curve";
import { textNumber } from "@/text/style";
import { FONT_SIZE_SCALE_REFERENCE } from "@/text/typography";
import { createAudioGainResolver, getElementFades, isElementSilent } from "@/timeline/audio-state";
import type { TimelineElement, TScene } from "@/timeline";
import { WORD_TOLERANCE } from "@/timeline/word-cuts";
import { TICKS_PER_SECOND } from "@/wasm";
import type { TranscriptMedia } from "./packed-transcript";
import type { visibleRangeElements } from "./range-view-project";
import { finding, REVIEW_LIMITS as L, type ReviewFinding } from "./review-findings";

export type Canvas = { width: number; height: number };
export type ReviewMedia = TranscriptMedia & { width?: number; height?: number; fileType?: string; present?: boolean; sourceFile?: string; type?: MediaType; light?: object };
export type Instance = ReturnType<typeof visibleRangeElements> extends Generator<infer T> ? T : never;
export const instanceKey = (item: Instance) => [...item.chain.map((parent) => parent.id), item.element.id].join("/");
export type Rect = { x: number; y: number; w: number; h: number };

export const geometry = (b: Rect, canvas: Canvas, sampledAt: number) => ({
	boundsX: b.x, boundsY: b.y, boundsWidth: b.w, boundsHeight: b.h, canvasWidth: canvas.width, canvasHeight: canvas.height, sampledAt,
});
/** Where a clip of `scene` is shown at a moment of it, with what it is attached to. */
const transformAt = (element: TimelineElement, localTime: number, { tracks, space }: TScene) =>
	shownTransform({ element, localTime, tracks, space: space === "3d" });
export const opacityAt = (element: TimelineElement, localTime: number, height: number) =>
	resolveOpacityAtTime({ baseOpacity: readOpacityFromParams({ params: element.params }), animations: element.animations, localTime }) *
	presetLayerAt(readPresetSettings(element.params), localTime, element.duration, height).opacity;

export function sampleTimes(from: number, to: number, fps: number) {
	const count = Math.min(13, Math.max(2, Math.ceil((to - from) * fps)));
	return Array.from({ length: count }, (_, i) => from + (to - from) * (i + 0.5) / count);
}

export function textFindings(samples: { at: number; bounds: Rect; fontPx: number; opacity: number }[], dimensions: Canvas,
	from: number, to: number, id: string, content: string, followsSpeech: boolean): ReviewFinding[] {
	const visible = samples.filter((sample) => sample.opacity >= 0.9);
	if (!visible.length) return [];
	const { width, height } = dimensions;
	const portrait = height > width;
	const smallest = Math.min(...visible.map(({ fontPx }) => fontPx * (portrait ? L.portraitWidth : L.landscapeWidth) / width));
	const inset = ({ bounds: b }: typeof visible[number]) => Math.min(b.x / width, b.y / height, 1 - (b.x + b.w) / width, 1 - (b.y + b.h) / height);
	const edge = visible.reduce((a, b) => inset(a) < inset(b) ? a : b);
	const margin = inset(edge);
	const measured = geometry(edge.bounds, dimensions, edge.at);
	const result: ReviewFinding[] = [];
	if (margin < L.margin) result.push(finding("text-at-edge", "warning", from, to, { margin, threshold: L.margin, ...measured }, [id]));
	else if (portrait) {
		const covered = {
			right: visible.some(({ bounds: b }) => b.x + b.w > width * (1 - L.overlayRight) && b.y + b.h > height * L.overlayRightFrom),
			top: visible.some(({ bounds: b }) => b.y < height * L.overlayTop),
			bottom: visible.some(({ bounds: b }) => b.y + b.h > height * (1 - L.overlayBottom)),
		};
		const side = (["bottom", "top", "right"] as const).find((name) => covered[name]);
		if (side) result.push(finding("text-in-app-overlay", "info", from, to, { side, bottom: L.overlayBottom, right: L.overlayRight, top: L.overlayTop }, [id]));
	}
	if (smallest < L.phoneTextPx) result.push(finding("small-text", "warning", from, to, { displayPixels: smallest, threshold: L.phoneTextPx, ...measured }, [id]));
	const characters = [...content.trim()].length;
	const needed = Math.max(L.minReadSeconds, characters / L.readCharsPerSecond);
	if (!followsSpeech && to - from + 1e-8 < needed) {
		result.push(finding("short-text", "warning", from, to, { seconds: to - from, needed, characters, ...measured }, [id]));
	}
	return result;
}

export function projectBounds(bounds: ElementBounds, canvas: Canvas, parents: ReturnType<typeof transformAt>[]) {
	const project = (x: number, y: number, scaleX: number, scaleY: number, rotate: number) => {
		const radians = rotate * Math.PI / 180;
		return { x: x * scaleX * Math.cos(radians) - y * scaleY * Math.sin(radians),
			y: x * scaleX * Math.sin(radians) + y * scaleY * Math.cos(radians) };
	};
	const points = [-1, 1].flatMap((a) => [-1, 1].map((b) => {
		const q = project(a * bounds.width / 2, b * bounds.height / 2, 1, 1, bounds.rotation);
		let x = q.x + bounds.cx, y = q.y + bounds.cy;
		for (const layer of parents) {
			const p = project(x - canvas.width / 2, y - canvas.height / 2, layer.scaleX, layer.scaleY, layer.rotate);
			x = p.x + canvas.width / 2 + layer.position.x;
			y = p.y + canvas.height / 2 + layer.position.y;
		}
		return { x, y };
	}));
	const x = Math.min(...points.map((p) => p.x)), y = Math.min(...points.map((p) => p.y));
	return { x, y, w: Math.max(...points.map((p) => p.x)) - x, h: Math.max(...points.map((p) => p.y)) - y };
}


/**
 * Places timeline instances on the canvas at a root time (seconds): their bounds in canvas pixels through
 * any compounds, opacity, whether they are turned or mirrored, and a text's font size in canvas pixels. Text is
 * measured with `measure`, or in the browser with the page's own measuring canvas.
 */
export function placeInstances(canvas: Canvas, assets: Map<string, { width?: number; height?: number }>,
	measure?: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D) {
	return (item: Instance, at: number) => {
		let ticks = at * TICKS_PER_SECOND;
		const levels: ReturnType<typeof transformAt>[] = [];
		let opacity = 1;
		for (const [i, parent] of item.chain.entries()) {
			const local = ticks - parent.startTime;
			opacity *= opacityAt(parent, local, canvas.height);
			levels.unshift(transformAt(parent, local, item.scenes[i]));
			ticks = local + parent.trimStart;
		}
		const element = item.element;
		const scene = item.scenes.at(-1)!;
		const localTime = ticks - element.startTime;
		opacity *= opacityAt(element, localTime, canvas.height);
		const bounds = getElementBounds({ element, canvasSize: canvas, localTime, textContext: measure, tracks: scene.tracks, space: scene.space === "3d",
			mediaAsset: "mediaId" in element ? assets.get(element.mediaId) : undefined });
		const own = transformAt(element, localTime, scene);
		return bounds && { at, opacity, bounds: projectBounds(bounds, canvas, levels), rotated: bounds.rotation !== 0 || levels.some((level) => level.rotate !== 0),
			mirrored: [own, ...levels].some((level) => level.scaleX < 0 || level.scaleY < 0),
			fontPx: element.type === "text" ? textNumber(element, "fontSize", 15, localTime) * canvas.height / FONT_SIZE_SCALE_REFERENCE *
				Math.abs(own.scaleY) *
				levels.reduce((scale, level) => scale * Math.abs(level.scaleY), 1) : 0 };
	};
}


/** The clips heard between `windowStart` and `windowEnd` (seconds), with their place in their source and their gain. */
export function audibleSounds(root: TScene, scenes: TScene[], media: ReviewMedia[], windowStart: number, windowEnd: number) {
	return collectAudibleCandidates({ tracks: root.tracks, scenes, rangeStart: windowStart * TICKS_PER_SECOND,
		duration: windowEnd * TICKS_PER_SECOND, mediaAssets: media.filter((asset) => asset.present !== false)
		.map((asset) => ({ ...asset, type: asset.type ?? "audio" as const })) }).flatMap(({ element, mediaAsset }) => {
			if (isElementSilent({ element })) return [];
			if (!(element.type === "audio" && element.sourceType === "library") && (!mediaAsset || !SUPPORTS_AUDIO.includes(mediaAsset.type))) return [];
			const mediaId = "mediaId" in element ? element.mediaId : element.sourceUrl;
			const speed = clipSpeed(element, TICKS_PER_SECOND);
			const from = element.startTime / TICKS_PER_SECOND, length = element.duration / TICKS_PER_SECOND;
			if (length <= 0) return [];
			const src = element.trimStart / TICKS_PER_SECOND;
			const gain = createAudioGainResolver({ element });
			const gainPoints = getChannelsFromData({ data: element.animations?.volume })
				.flatMap(({ keys }) => keys.map(({ time }) => time / TICKS_PER_SECOND));
			const { fadeIn, fadeOut } = getElementFades({ element });
			if (fadeIn > 0) gainPoints.push(fadeIn);
			if (fadeOut > 0) gainPoints.push(length - fadeOut);
			gainPoints.sort((a, b) => a - b);
			const minimumGain = (start: number, end: number) => {
				if (!gainPoints.length) return gain(start);
				let minimum = Math.min(gain(start), gain((start + end) / 2), gain(end));
				let low = 0, high = gainPoints.length;
				while (low < high) {
					const middle = (low + high) >>> 1;
					if (gainPoints[middle] <= start) low = middle + 1;
					else high = middle;
				}
				for (let i = low; i < gainPoints.length && gainPoints[i] < end; i++) {
					minimum = Math.min(minimum, gain(gainPoints[i]));
				}
				return minimum;
			};
			return [{ element, mediaId, from, to: from + length, src, srcEnd: src + speed.sourceAt(length),
				speed, minimumGain,
				audible: (time: number) => time >= from && time <= from + length && gain(time - from) > 0.001 }];
	});
}

export type AudibleSound = ReturnType<typeof audibleSounds>[number];

/**
 * Words cut at an edit: a heard clip that starts or ends inside a word of its source's transcript, unless the
 * next clip goes on from the same place. A warning when more of the word is lost than stored timings can miss.
 */
export function cutWordFindings(sounds: AudibleSound[], assets: Map<string, ReviewMedia>, instancesByKey: Map<string, Instance>,
	windowStart: number, windowEnd: number): ReviewFinding[] {
	const findings: ReviewFinding[] = [];
	const wordCuts = new Set<string>();
	// Each source's words are read once, however many of its clips are heard.
	const wordsOf = new Map<string, ReturnType<typeof parseSourceWords>>();
	for (const sound of sounds) {
		if (!wordsOf.has(sound.mediaId)) wordsOf.set(sound.mediaId, parseSourceWords(assets.get(sound.mediaId)?.words));
		const words = wordsOf.get(sound.mediaId) ?? [];
		for (const entering of [true, false]) {
			const at = entering ? sound.from : sound.to;
			if (at < windowStart || at > windowEnd) continue;
			const source = entering ? sound.src : sound.srcEnd;
			if (!sound.audible(at + (entering ? 0.005 : -0.005))) continue;
			// As close to a word as a cut on a frame comes is not in it, as for cut: "words", which this sends to.
			const word = words.find((w) => w.start + WORD_TOLERANCE < source && source < w.end - WORD_TOLERANCE);
			if (!word) continue;
			const continued = sounds.some((other) => other !== sound && other.mediaId === sound.mediaId &&
				Math.abs((entering ? other.to : other.from) - at) < 1e-5 &&
				Math.abs((entering ? other.srcEnd : other.src) - source) < 0.005 &&
				other.audible(at + (entering ? -0.005 : 0.005)));
			if (continued) continue;
			const missing = entering ? source - word.start : word.end - source;
			const key = `${at}:${sound.mediaId}:${word.start}`;
			if (wordCuts.has(key)) continue;
			wordCuts.add(key);
			const placed = instancesByKey.get(sound.element.id);
			findings.push(finding("cut-word", missing > L.clippedWordSeconds ? "warning" : "info", at, at,
				{ word: word.text, sourceCut: source, wordStart: word.start, wordEnd: word.end, missing, threshold: L.clippedWordSeconds,
					instance: sound.element.id }, [placed?.element.id ?? sound.element.id]));
		}
	}
	return findings;
}
