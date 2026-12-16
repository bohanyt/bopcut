import path from "node:path";
import { clipSpeed } from "@/retime/curve";
import { withToolScratch } from "@/retrieval/process";
import type { TimelineElement, TScene } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { findFlashes, outputClip, timelineItems } from "./draft-check";
import { decodeWindow, mediaFile, MissingFfmpeg, type PictureMedia } from "./draft-check-pictures";
import { activePictureFrame, rms, type PictureFrame } from "./draft-picture-metrics";

type SetOp = { op: "set"; match: { id: string }; start?: number; trimStart?: number; duration: number };
type Item = { element: TimelineElement; clip: Parameters<typeof outputClip>[0]; origin: number };
export type GapClosing = { from: number; to: number; frames: number; how: "extend" | "pull"; clip: ReturnType<typeof outputClip>; op: SetOp };
export type GapLeft = { from: number; to: number; frames: number; clips: ReturnType<typeof outputClip>[]; reasons: string[] };
export type GapPlan = { ops: SetOp[]; closed: GapClosing[]; left: GapLeft[]; missingFfmpeg: boolean };
/** Reads the source frames from `from` to `to` (seconds): the shown ones and the ones a fix would add. */
export type ReadFrames = (asset: PictureMedia, from: number, to: number) => Promise<PictureFrame[]>;

const seconds = (ticks: number) => Number((ticks / TICKS_PER_SECOND).toFixed(6));
const exact = (ticks: number) => ticks / TICKS_PER_SECOND;

/**
 * Whether the frames on screen from `from` up to and including the one at `to` hold a cut: a jump of at least
 * `cutDistance` that is also four times the typical change of all frames read (mostly ones the clip shows).
 */
function crossesCut(frames: PictureFrame[], from: number, to: number, cutDistance: number) {
	const first = activePictureFrame(frames, from, Infinity);
	if (!first) return "its source frames could not be read";
	const changes = frames.slice(1).map((frame, i) => rms(frames[i].rgb, frame.rgb)).sort((a, b) => a - b);
	const jump = Math.max(cutDistance, 4 * (changes[Math.floor(changes.length / 2)] ?? 0));
	const shown = [first, ...frames.filter(frame => frame.at > first.at && frame.at <= to)];
	for (let i = 1; i < shown.length; i++) {
		if (rms(shown[i - 1].rgb, shown[i].rgb) >= jump) return "a scene cut lies in the frames it would add";
	}
}

/**
 * Closes each 1–3 frame gap between two video or image clips of the root timeline: the clip before it runs
 * on (it keeps its start), or else the clip after it starts earlier (it keeps its end). A video clip changes
 * only when its file has those frames and they hold no scene cut. Gaps under a compound clip stay.
 */
export async function planGapClosing({ root, scenes, media, directory, from, to, fps, cutDistance, signal, read }: {
	root: TScene; scenes: TScene[]; media: PictureMedia[]; directory: string; from: number; to: number; fps: number;
	cutDistance: number; signal: AbortSignal; read?: ReadFrames;
}): Promise<GapPlan> {
	const start = Math.round(from * TICKS_PER_SECOND), end = Math.round(to * TICKS_PER_SECOND);
	const ticksPerFrame = TICKS_PER_SECOND / fps;
	const items: Item[] = [];
	for (const { element, clip, origin } of timelineItems(root, scenes, signal, { truncated: false })) {
		if (element.type === "video" || element.type === "image") items.push({ element, clip, origin });
	}
	const gaps = findFlashes(items.map(({ clip }) => clip), start, end, ticksPerFrame)
		.filter(flash => flash.kind === "flash" && flash.cause === "gap");
	const plan: GapPlan = { ops: [], closed: [], left: [], missingFfmpeg: false };
	if (!gaps.length) return plan;
	const assets = new Map(media.map(asset => [asset.id, asset]));
	const changed = new Set<string>();
	const run = async (readFrames: ReadFrames) => {
		for (const gap of gaps) {
			signal.throwIfAborted();
			const ended = gap.touched.filter(index => items[index].clip.to <= gap.from && items[index].clip.to > gap.from - ticksPerFrame);
			const started = gap.touched.filter(index => items[index].clip.from >= gap.to && items[index].clip.from < gap.to + ticksPerFrame);
			const row = { from: seconds(gap.from), to: seconds(gap.to), frames: gap.frames };
			const clips = gap.touched.map(index => outputClip(items[index].clip));
			if (ended.length !== 1 || started.length !== 1) {
				plan.left.push({ ...row, clips, reasons: ["more than one clip ends or starts at this gap"] });
				continue;
			}
			const before = items[ended[0]], after = items[started[0]];
			const length = after.clip.from - before.clip.to;
			const reasons: string[] = [];
			const fix = async (item: Item, how: "extend" | "pull"): Promise<SetOp | undefined> => {
				const { element, clip, origin } = item;
				const refuse = (reason: string): undefined => { reasons.push(`${element.name || element.id}: ${reason}`); };
				if (clip.address.path) return refuse("it is inside a compound clip");
				if (changed.has(element.id)) return refuse("it already changes for another gap");
				if ("locked" in element && element.locked) return refuse("it is locked");
				if (element.type !== "video" && element.type !== "image") return;
				const speed = clipSpeed(element);
				const source = Math.round(how === "extend" ? speed.sourceAt(element.duration + length) - speed.sourceAt(element.duration) : -speed.sourceAt(-length));
				const op: SetOp = how === "extend"
					? { op: "set", match: { id: element.id }, duration: exact(element.duration + length) }
					: { op: "set", match: { id: element.id }, start: exact(element.startTime - length),
						...(element.type === "video" && { trimStart: exact(element.trimStart - source) }), duration: exact(element.duration + length) };
				if (element.type === "image") return op;
				if ((how === "extend" ? element.trimEnd : element.trimStart) < source) {
					return refuse(how === "extend" ? "its file has no more frames after its end" : "its file has no more frames before its start");
				}
				const asset = assets.get(element.mediaId);
				if (!asset) return refuse("its media file is not in the project");
				const edge = (element.trimStart + speed.sourceAt(how === "extend" ? clip.to - origin : clip.from - origin)) / TICKS_PER_SECOND;
				// A quarter second the clip already shows gives the typical change between its frames.
				const [first, last] = how === "extend" ? [edge - 0.25, edge + source / TICKS_PER_SECOND] : [edge - source / TICKS_PER_SECOND - 0.05, edge + 0.25];
				let frames: PictureFrame[];
				try {
					frames = await readFrames(asset, Math.max(0, first), last);
				} catch (error) {
					if (error instanceof MissingFfmpeg) {
						plan.missingFfmpeg = true;
						return refuse("FFmpeg is needed to check its frames");
					}
					return refuse("its source frames could not be read");
				}
				const cut = how === "extend"
					? crossesCut(frames, edge - 1e-6, edge + source / TICKS_PER_SECOND - 1e-6, cutDistance)
					: crossesCut(frames, edge - source / TICKS_PER_SECOND, edge, cutDistance);
				return cut ? refuse(cut) : op;
			};
			const extended = await fix(before, "extend");
			const op = extended ?? await fix(after, "pull");
			if (!op) {
				plan.left.push({ ...row, clips, reasons });
				continue;
			}
			const item = extended ? before : after;
			changed.add(item.element.id);
			plan.ops.push(op);
			plan.closed.push({ ...row, how: extended ? "extend" : "pull", clip: outputClip(item.clip), op });
		}
	};
	if (read) await run(read);
	else {
		await withToolScratch(signal, path.dirname(directory), async (temp) => {
			await run(async (asset, first, last) => {
				const file = await mediaFile(directory, asset);
				if (!file) throw new Error("missing media");
				return (await decodeWindow(file, first, last - first, temp, path.dirname(directory), signal, false)).frames;
			});
		});
	}
	return plan;
}
