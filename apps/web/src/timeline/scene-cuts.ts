// Where a video clip changes shot (#1711), from small grey frames of it: how much each frame differs from
// the one before, judged against how much the frames around it change (as PySceneDetect's adaptive
// detector does), so fast motion and pans are not taken for cuts. A flash that goes back to the same
// picture is not a cut either, and shots shorter than a set length are not made. The editor reads the
// frames with WebCodecs (scene-cut-frames) and splits the clip as one step (splitClipAtTimes).
import type { FrameRate } from "opencut-wasm";
import { getSourceTimeAtClipTime } from "@/retime/resolve";
import type { RetimeConfig, SceneTracks, TimelineElement, VideoElement } from "@/timeline";
import { isLockedElement } from "@/timeline/lock";
import { splitElementAt } from "@/timeline/split";
import { TICKS_PER_SECOND, type MediaTime } from "@/wasm";

/** How wide the frames are read (pixels): enough to see a cut, cheap to compare. */
export const SCENE_FRAME_WIDTH = 48;
/** 0 finds only the clearest cuts, 100 the faintest. */
export const SCENE_SENSITIVITY = { min: 0, max: 100, step: 1, default: 50 } as const;
/** The shortest shot it makes (seconds): flashes and fast pans do not leave tiny clips. */
export const SCENE_SHORTEST = { min: 0.1, max: 10, step: 0.1, default: 0.5 } as const;

/** Frames on each side a frame's change is judged against. */
const AROUND = 2;
/** How long the picture must stay changed after a cut (seconds): one that comes back was a flash. */
const SETTLE_SECONDS = 0.25;
/** The side of the blocks a frame's outline is averaged over, for telling a flash from a cut. */
const BLOCK = 4;

/** What the detector keeps of each frame: its change from the one before and a coarse outline of it. */
export type SceneSignal = {
	/** Mean absolute grey difference from the frame before (0–255); the first frame's is 0. */
	changes: Float32Array;
	/** Each frame's outline (block means), `outlineSize` values each, one after another. */
	outlines: Uint8Array;
	outlineSize: number;
};

/** Collects frames one at a time, so a long clip's frames need not all be held at once. */
export function sceneSignalBuilder() {
	const changes: number[] = [];
	const outlines: Uint8Array[] = [];
	let previous: Uint8Array | null = null;
	let outlineSize = 0;
	return {
		/** The next frame's grey pixels (`width` × `height`, row by row). */
		add(data: Uint8Array, width: number, height: number): void {
			let change = 0;
			if (previous && previous.length === data.length && data.length) {
				let sum = 0;
				for (let i = 0; i < data.length; i++) sum += Math.abs(data[i] - previous[i]);
				change = sum / data.length;
			}
			changes.push(change);
			const outline = outlineOf(data, width, height);
			outlineSize ||= outline.length;
			outlines.push(outline.length === outlineSize ? outline : new Uint8Array(outlineSize));
			previous = Uint8Array.from(data);
		},
		done(): SceneSignal {
			const joined = new Uint8Array(outlines.length * outlineSize);
			outlines.forEach((outline, index) => joined.set(outline, index * outlineSize));
			return { changes: Float32Array.from(changes), outlines: joined, outlineSize };
		},
	};
}

function outlineOf(data: Uint8Array, width: number, height: number): Uint8Array {
	const columns = Math.max(1, Math.ceil(width / BLOCK)), rows = Math.max(1, Math.ceil(height / BLOCK));
	const sums = new Float64Array(columns * rows), counts = new Uint16Array(columns * rows);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const cell = Math.floor(y / BLOCK) * columns + Math.floor(x / BLOCK);
			sums[cell] += data[y * width + x] ?? 0;
			counts[cell]++;
		}
	}
	return Uint8Array.from(sums, (sum, cell) => (counts[cell] ? Math.round(sum / counts[cell]) : 0));
}

function outlineDistance(signal: SceneSignal, a: number, b: number): number {
	const size = signal.outlineSize;
	if (!size) return 0;
	let sum = 0;
	for (let i = 0; i < size; i++) sum += Math.abs(signal.outlines[a * size + i] - signal.outlines[b * size + i]);
	return sum / size;
}

/**
 * Whether the change into frame `index` is an edge of a flash rather than a cut: within `settle` frames
 * after it, the picture goes back to the one before it, or within `settle` frames before it, the picture
 * was already the one after it.
 */
function flashEdge(signal: SceneSignal, index: number, settle: number): boolean {
	const count = signal.changes.length;
	// Back to the same picture, not just a similar brightness (a fade-in after a cut to black is not a flash).
	const close = 0.3 * outlineDistance(signal, index - 1, index);
	for (let later = index + 1; later <= Math.min(count - 1, index + settle); later++) {
		if (outlineDistance(signal, index - 1, later) < close) return true;
	}
	for (let earlier = Math.max(0, index - 1 - settle); earlier < index - 1; earlier++) {
		if (outlineDistance(signal, earlier, index) < close) return true;
	}
	return false;
}

/** How big a change must be, and how many times the change around it, at a sensitivity (0–100). */
export function sceneThresholds(sensitivity: number): { change: number; ratio: number } {
	const strict = 1 - Math.min(1, Math.max(0, sensitivity / 100));
	return { change: 4 + 13 * strict, ratio: 2 + 2.5 * strict };
}

/**
 * The frames that start a new shot (indexes into the signal, from 1), in order. A frame is a cut when it
 * changed by at least the sensitivity's amount and by that many times the mean change of the `AROUND`
 * frames on each side; when it is not an edge of a flash (the picture goes back within `settleFrames`);
 * and when it leaves no shot shorter than `shortestFrames` (of two cuts too close, the bigger change stays).
 */
export function findSceneCuts(signal: SceneSignal, { sensitivity, shortestFrames, settleFrames }: {
	sensitivity: number; shortestFrames: number; settleFrames: number;
}): number[] {
	const { changes } = signal;
	const count = changes.length;
	const needed = sceneThresholds(sensitivity);
	const shortest = Math.max(1, Math.round(shortestFrames));
	const candidates: { index: number; change: number }[] = [];
	for (let index = 1; index < count; index++) {
		const change = changes[index];
		if (change < needed.change) continue;
		let sum = 0, around = 0;
		for (let other = index - AROUND; other <= index + AROUND; other++) {
			// A change of exactly 0 is the same frame read again (a source slower than the project), not a still
			// picture: counted, it would halve the motion around a pan and make each of its frames look like a cut.
			if (other === index || other < 1 || other >= count || changes[other] === 0) continue;
			sum += changes[other];
			around++;
		}
		// A still picture around it changes by about nothing: 1 grey level keeps a small cut from being a huge ratio.
		if (change / Math.max(1, around ? sum / around : 0) < needed.ratio) continue;
		if (flashEdge(signal, index, Math.max(1, Math.round(settleFrames)))) continue;
		candidates.push({ index, change });
	}
	candidates.sort((a, b) => b.change - a.change || a.index - b.index);
	// In order, so each candidate is checked against its two kept neighbours only.
	const kept: number[] = [];
	for (const { index } of candidates) {
		if (index < shortest || count - index < shortest) continue;
		const at = sortedPosition(kept, index);
		if ((at > 0 && index - kept[at - 1] < shortest) || (at < kept.length && kept[at] - index < shortest)) continue;
		kept.splice(at, 0, index);
	}
	return kept;
}

/** Where `value` goes in the ascending `sorted`. */
function sortedPosition(sorted: number[], value: number): number {
	let low = 0, high = sorted.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (sorted[middle] < value) low = middle + 1;
		else high = middle;
	}
	return low;
}

/** The project frames a clip shows: the first one's number, and the source second to read for each. */
export type ClipFrames = { first: number; frameTicks: number; times: number[] };

/**
 * The timeline frames `element` shows (those that start inside it) and, for each, the source time (seconds)
 * at the middle of that frame, where its picture is read.
 */
export function clipFrames(element: { startTime: number; duration: number; trimStart: number; retime?: RetimeConfig }, fps: FrameRate): ClipFrames {
	const frameTicks = (TICKS_PER_SECOND * fps.denominator) / fps.numerator;
	const end = element.startTime + element.duration;
	const first = Math.ceil(element.startTime / frameTicks - 1e-6);
	const count = Math.max(0, Math.ceil(end / frameTicks - 1e-6) - first);
	const times = Array.from({ length: count }, (_, index) => {
		const clipTime = Math.min(element.duration - 1, (first + index + 0.5) * frameTicks - element.startTime);
		return (element.trimStart + getSourceTimeAtClipTime({ clipTime: Math.max(0, clipTime), trimStart: element.trimStart, retime: element.retime })) / TICKS_PER_SECOND;
	});
	return { first, frameTicks, times };
}

/** The cuts as timeline times, from frame indexes of `clipFrames`. */
export function cutTimes(frames: ClipFrames, cuts: number[]): MediaTime[] {
	return cuts.map((index) => Math.round((frames.first + index) * frames.frameTicks) as MediaTime);
}

/** Finds the cuts of a clip from its signal, with the settings in seconds. */
export function sceneCutsOfClip({ signal, frames, fps, sensitivity = SCENE_SENSITIVITY.default, shortest = SCENE_SHORTEST.default }: {
	signal: SceneSignal; frames: ClipFrames; fps: FrameRate; sensitivity?: number; shortest?: number;
}): MediaTime[] {
	const perSecond = fps.numerator / fps.denominator;
	const cuts = findSceneCuts(signal, { sensitivity, shortestFrames: shortest * perSecond, settleFrames: SETTLE_SECONDS * perSecond });
	return cutTimes(frames, cuts);
}

/**
 * `tracks` with the video clip split at each of `times` (timeline times inside it), all parts keeping its
 * name; null when the clip is gone, locked, or not split at any of them. `newId` gives each new part's id;
 * `partOf` may change each part (the first keeps the clip's id), as its agentId or human fields.
 */
export function splitClipAtTimes({ tracks, trackId, elementId, times, newId, partOf = (part) => part }: {
	tracks: SceneTracks;
	trackId: string;
	elementId: string;
	times: readonly MediaTime[];
	newId: () => string;
	partOf?: (part: TimelineElement, index: number, clip: VideoElement) => TimelineElement;
}): { tracks: SceneTracks; parts: string[] } | null {
	const all = [tracks.main, ...tracks.overlay, ...tracks.audio];
	const track = all.find(({ id }) => id === trackId);
	const clip = track?.elements.find(({ id }) => id === elementId);
	if (!track || clip?.type !== "video" || isLockedElement(track, clip)) return null;
	const at = [...new Set(times)].filter((time) => time > clip.startTime && time < clip.startTime + clip.duration).sort((a, b) => a - b);
	const parts: TimelineElement[] = [];
	let rest: TimelineElement = clip;
	for (const time of at) {
		const rightId = newId();
		const split = splitElementAt({ element: rest, splitTime: time, rightId, boundaryIdPrefix: rightId });
		if (!split) continue;
		parts.push(split.left);
		rest = split.right;
	}
	if (!parts.length) return null;
	parts.push(rest);
	const named = parts.map((part, index) => partOf({ ...part, name: clip.name } as TimelineElement, index, clip));
	const replace = <T extends { id: string; elements: TimelineElement[] }>(owner: T): T =>
		owner.id === trackId ? { ...owner, elements: owner.elements.flatMap((element) => (element.id === clip.id ? named : [element])) } : owner;
	return {
		tracks: { ...tracks, main: replace(tracks.main), overlay: tracks.overlay.map(replace), audio: tracks.audio.map(replace) },
		parts: named.map(({ id }) => id),
	};
}
