import { createCanvas } from "@napi-rs/canvas";
import { readOpacityFromParams, buildTransformFromParams } from "@/rendering";
import { getElementBounds } from "@/preview/element-bounds";
import { readPictureBox } from "@/media/picture-box";
import { readHeld } from "@/rendering/held";
import { peakShakeIntensity, readShakeSettings } from "@/rendering/shake";
import { clipSpeed } from "@/retime/curve";
import type { TimelineElement, TScene } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { timelineTranscript } from "./packed-transcript";
import { visibleRangeElements } from "./range-view-project";
import {
	audibleSounds, cutWordFindings, geometry, instanceKey, opacityAt, placeInstances, projectBounds, sampleTimes, textFindings,
	type Canvas, type Instance, type Rect, type ReviewMedia,
} from "./review-checks";
import { finding, REVIEW_LIMITS as L, unusualPauses, type ReviewFinding } from "./review-findings";

// Kept here for the server's review and its callers.
export { instanceKey, textFindings, type Instance, type ReviewMedia };

const normalized = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(" ") ?? "";
const intersects = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
	Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const localSeconds = (element: TimelineElement, at: number) => at - element.startTime / TICKS_PER_SECOND;

export function reviewOpacity(item: Instance, at: number, height: number) {
	let ticks = at * TICKS_PER_SECOND;
	let opacity = 1;
	for (const parent of item.chain) {
		const local = ticks - parent.startTime;
		opacity *= opacityAt(parent, local, height);
		ticks = local + parent.trimStart;
	}
	return opacity * opacityAt(item.element, ticks - item.element.startTime, height);
}

/** Source rectangle visible through the canvas for a static axis-aligned placement. */
export function reviewSourceCrop(item: Instance, canvas: Canvas, media: ReviewMedia) {
	const { element, chain } = item;
	if ((element.type !== "video" && element.type !== "image") || !media.width || !media.height || readPictureBox(element.params)) return null;
	const transform = buildTransformFromParams({ params: element.params });
	if (!transform.scaleX || !transform.scaleY || transform.rotate) return null;
	// A compound is rasterized to its parent canvas before its own transform is applied.
	if (chain.some((parent) => {
		const { rotate, scaleX, scaleY, position } = buildTransformFromParams({ params: parent.params });
		return rotate || scaleX !== 1 || scaleY !== 1 || position.x || position.y;
	})) return null;
	if ([...chain, element].some((part) => {
		if (part.attachedTo || readHeld(part.params)) return true;
		const shake = readShakeSettings(part.params);
		return (shake && (peakShakeIntensity(shake, part.animations) || shake.rotation)) ||
			Object.keys(part.animations ?? {}).some((key) => key.startsWith("transform")) ||
			("masks" in part && part.masks?.length) || ("effects" in part && part.effects?.length) ||
			(part.params.blendMode && part.params.blendMode !== "normal") ||
			(part.params["animation.in"] && part.params["animation.in"] !== "none") ||
			(part.params["animation.out"] && part.params["animation.out"] !== "none");
	})) return null;
	const bounds = getElementBounds({ element, canvasSize: canvas, localTime: 0, mediaAsset: media });
	if (!bounds) return null;
	const placed = projectBounds(bounds, canvas, []);
	const x0 = Math.max(0, placed.x), x1 = Math.min(canvas.width, placed.x + placed.w);
	const y0 = Math.max(0, placed.y), y1 = Math.min(canvas.height, placed.y + placed.h);
	if (x1 <= x0 || y1 <= y0) return null;
	const x = Math.max(0, Math.ceil((x0 - placed.x) / placed.w * media.width - 1e-8));
	const y = Math.max(0, Math.ceil((y0 - placed.y) / placed.h * media.height - 1e-8));
	const right = Math.min(media.width, Math.floor((x1 - placed.x) / placed.w * media.width + 1e-8));
	const bottom = Math.min(media.height, Math.floor((y1 - placed.y) / placed.h * media.height + 1e-8));
	if (right <= x || bottom <= y) return null;
	return { x: transform.scaleX < 0 ? media.width - right : x, y: transform.scaleY < 0 ? media.height - bottom : y,
		width: right - x, height: bottom - y, coverage: (x1 - x0) * (y1 - y0) / (canvas.width * canvas.height) };
}

/** Places timeline instances on the canvas at a root time (seconds), measuring text with the server's canvas. */
export function instancePlacer(canvas: Canvas, assets: Map<string, { width?: number; height?: number }>) {
	return placeInstances(canvas, assets, createCanvas(1, 1).getContext("2d") as unknown as CanvasRenderingContext2D);
}

export function inspectTimeline(root: TScene, scenes: TScene[], media: ReviewMedia[], canvas: Canvas, duration: number, fps: number,
	{ from: windowStart, to: windowEnd } = { from: 0, to: duration }) {
	const assets = new Map(media.map((asset) => [asset.id, asset]));
	const instances = Array.from(visibleRangeElements(root, scenes, { from: windowStart, to: windowEnd, rows: 1 }),
		(item) => ({ ...item, start: Math.max(item.start, windowStart), end: Math.min(item.end, windowEnd) }));
	const instancesByKey = new Map(instances.map((item) => [instanceKey(item), item]));
	const sounds = audibleSounds(root, scenes, media, windowStart, windowEnd);
	const cuts = new Map<number, Set<string>>();
	const addCut = (time: number, id: string) => {
		if (time <= windowStart + 1e-8 || time >= windowEnd - 1e-8) return;
		const stamp = Math.round(time * TICKS_PER_SECOND) / TICKS_PER_SECOND;
		const ids = cuts.get(stamp) ?? new Set<string>();
		ids.add(id); cuts.set(stamp, ids);
	};
	const findings: ReviewFinding[] = [];
	const mutedTracks = new Set<string>();
	for (const { element, track, start, end } of instances) {
		if (element.type === "audio" || element.type === "video" || element.type === "image" || element.type === "compound") {
			addCut(start, element.id); addCut(end, element.id);
		}
		if ("mediaId" in element && assets.get(element.mediaId)?.present === false) {
			findings.push(finding("missing-media", "error", start, end, { mediaId: element.mediaId }, [element.id]));
		}
		if ("muted" in track && track.muted && !mutedTracks.has(track.id)) {
			mutedTracks.add(track.id);
			findings.push(finding("muted-track", "info", start, end, { trackId: track.id, elements: track.elements.length }, track.elements.map((clip) => clip.id)));
		}
	}
	findings.push(...cutWordFindings(sounds, assets, instancesByKey, windowStart, windowEnd));
	const words = timelineTranscript(root, scenes, media, { from: windowStart, to: windowEnd, groupWords: false }).flatMap((clip) =>
		clip.phrases.filter((word) => sounds.some((sound) => sound.element.id === clip.id &&
			sampleTimes(word.start, word.end, fps).some(sound.audible))).map((word) => ({ ...word, clipId: clip.id })))
		.sort((a, b) => a.start - b.start);
	findings.push(...unusualPauses(words.map((word) => ({ from: word.start, to: word.end }))));

	const clips = instances.filter(({ element }) => element.type === "video" || element.type === "image" || element.type === "audio");
	const byMedia = new Map<string, Array<{ instance: Instance; start: number; end: number }>>();
	for (const instance of clips.sort((a, b) => a.start - b.start)) {
		const { element } = instance;
		if (!("mediaId" in element)) continue;
		const shift = instance.chain.reduce((sum, item) => sum + (item.startTime - item.trimStart) / TICKS_PER_SECOND, 0);
		const speed = clipSpeed(element, TICKS_PER_SECOND);
		const from = localSeconds(element, instance.start - shift);
		const start = element.trimStart / TICKS_PER_SECOND + speed.sourceAt(from);
		const end = element.trimStart / TICKS_PER_SECOND + speed.sourceAt(from + instance.end - instance.start);
		const entries = byMedia.get(element.mediaId) ?? [];
		let related = 0;
		let repeat: ReviewFinding | undefined;
		for (const other of entries) {
			const overlap = Math.min(other.end, end) - Math.max(other.start, start);
			if (overlap < L.repeatSeconds || overlap < L.repeatFraction * Math.max(end - start, other.end - other.start)) continue;
			const gap = Math.abs(instance.start - other.instance.start);
			const heard = [instance, other.instance].every((item) => sounds.some((sound) => sound.element.id === instanceKey(item) && sound.audible((item.start + item.end) / 2)));
			const severity = heard && gap <= L.nearbyRepeatSeconds ? "warning" : "info";
			related++;
			if (repeat?.severity === "warning" && severity === "info") continue;
			repeat = finding("repeated-source", severity, instance.start, instance.end,
				{ mediaId: element.mediaId, sourceStart: start, sourceEnd: end, otherSourceStart: other.start, otherSourceEnd: other.end, overlap, gap, heard },
				[other.instance.element.id, element.id]);
		}
		if (repeat) { repeat.values.matches = related; findings.push(repeat); }
		entries.push({ instance, start, end });
		byMedia.set(element.mediaId, entries);
	}

	const sample = instancePlacer(canvas, assets);
	const texts = instances.filter(({ element }) => element.type === "text");
	for (const item of texts) {
		if (item.element.type !== "text") continue;
		const content = String(item.element.params.content ?? "");
		if (!content.trim()) continue;
		const contentWords = normalized(content);
		const spoken = normalized(words.filter((word) => word.start < item.end + 0.15 && word.end > item.start - 0.15)
			.map((word) => word.text).join(" "));
		const followsSpeech = !!item.element.caption?.words?.length || (!!contentWords && ` ${spoken} `.includes(` ${contentWords} `));
		const samples = sampleTimes(item.start, item.end, fps).flatMap((at) => sample(item, at) ?? []);
		findings.push(...textFindings(samples, canvas, item.start, item.end, item.element.id, content, followsSpeech));
		const layer = instances.indexOf(item);
		for (let i = 0; i < layer; i++) {
			const other = instances[i];
			if (other.element.type !== "text" && other.element.type !== "image" && other.element.type !== "video") continue;
			const from = Math.max(item.start, other.start), to = Math.min(item.end, other.end);
			if (to - from < 2 / fps - 1e-8) continue;
			const sameGroup = (item.element.groupId && item.element.groupId === other.element.groupId) ||
				(item.chain.length && other.chain.some((parent) => parent.id === item.chain.at(-1)?.id));
			if (other.element.type === "text" && sameGroup) continue;
			const pairs = sampleTimes(from, to, fps).flatMap((time) => {
				const a = sample(item, time), b = sample(other, time);
				if (!a || !b || a.rotated || b.rotated || a.opacity < 0.9 || b.opacity < 0.9) return [];
				const area = intersects(a.bounds, b.bounds);
				const smaller = Math.min(a.bounds.w * a.bounds.h, b.bounds.w * b.bounds.h);
				return [{ smaller: smaller > 0 ? area / smaller : 0, text: a.bounds.w * a.bounds.h > 0 ? area / (a.bounds.w * a.bounds.h) : 0,
					evidence: geometry(a.bounds, canvas, time) }];
			});
			const ids = [item.element.id, other.element.id];
			if (other.element.type === "text") {
				if (normalized(String(other.element.params.content ?? "")) === contentWords && pairs.every((p) => p.smaller >= L.layeredBox)) continue;
				const overlaps = pairs.filter((p) => p.smaller >= L.overlap);
				if (overlaps.length >= 2) findings.push(finding("text-overlap", "warning", from, to,
					{ overlap: Math.max(...overlaps.map((p) => p.smaller)), threshold: L.overlap, samples: overlaps.length, ...overlaps[0].evidence }, ids));
			} else {
				const covered = pairs.filter((p) => p.text >= L.cover);
				if (covered.length < 2) continue;
				const staticOpacity = [item, other].every((entry) => [...entry.chain, entry.element].every((part) => !part.animations &&
					readOpacityFromParams({ params: part.params }) === 1 && !("masks" in part && part.masks?.length) &&
					!("effects" in part && part.effects?.length) && (!part.params.blendMode || part.params.blendMode === "normal") &&
					(!part.params["animation.in"] || part.params["animation.in"] === "none") && (!part.params["animation.out"] || part.params["animation.out"] === "none")));
				const asset = assets.get(other.element.mediaId);
				const opaque = staticOpacity && asset?.present && asset.fileType === "image/jpeg" &&
					covered.length === sampleTimes(from, to, fps).length;
				findings.push(finding("covered-text", opaque ? "warning" : "info", from, to,
					{ coverage: Math.min(...covered.map((p) => p.text)), threshold: L.cover, opaque: !!opaque, ...covered[0].evidence }, ids));
			}
		}
	}
	return { cuts: [...cuts].sort(([a], [b]) => a - b).map(([at, ids]) => ({ at, elementIds: [...ids] })), findings, instances, sounds, words };
}
