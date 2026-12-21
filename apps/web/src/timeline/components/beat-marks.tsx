import { memo, useMemo } from "react";
import type { MediaBeats } from "@/media/beats";
import type { TimelineElement } from "@/timeline";
import { beatsOnClip, type ClipBeat } from "@/timeline/clip-beats";
import { TICKS_PER_SECOND } from "@/wasm";
import { useEditor } from "@/editor/use-editor";

/** Marks closer together than this (pixels) run into a line. */
const CLOSEST = 12;

/** Every how many beats one is marked at this zoom, so the marks stay apart: 1, 2, a bar, two bars, … */
export function beatsPerMark(beats: readonly ClipBeat[], pixelsPerSecond: number): number {
	if (beats.length < 2) return 1;
	const between = ((beats[beats.length - 1].time - beats[0].time) / (beats.length - 1) / TICKS_PER_SECOND) * pixelsPerSecond;
	let every = 1;
	while (between * every < CLOSEST && every < 1024) every *= 2;
	return every;
}

/** A dot per beat, `x` in ticks from the clip's start. A line of no length with round ends is a dot, however wide the clip is drawn. */
const dots = (beats: readonly ClipBeat[], start: number) => beats.map(({ time }) => `M${time - start} 0h0`).join("");

/** The beats of the music a clip plays, as dots along its lower edge; the first of each bar is bigger. */
export const BeatMarks = memo(function BeatMarks({ element, beats, pixelsPerSecond }: { element: TimelineElement; beats: MediaBeats; pixelsPerSecond: number }) {
	const fps = useEditor((editor) => editor.project.getActiveOrNull()?.settings.fps);
	const onClip = useMemo(() => (fps ? beatsOnClip(element, beats, fps) : []), [element, beats, fps]);
	const every = beatsPerMark(onClip, pixelsPerSecond);
	const paths = useMemo(() => {
		const marked = onClip.filter(({ index }) => index % every === 0);
		return { bars: dots(marked.filter(({ index }) => index % 4 === 0), element.startTime), others: dots(marked.filter(({ index }) => index % 4 !== 0), element.startTime) };
	}, [onClip, every, element.startTime]);
	if (onClip.length === 0) return null;
	return (
		<svg
			data-beat-marks={every}
			aria-hidden="true"
			className="pointer-events-none absolute inset-x-0 bottom-1 h-px w-full overflow-visible"
			viewBox={`0 0 ${element.duration} 1`}
			preserveAspectRatio="none"
			fill="none"
			strokeLinecap="round"
		>
			{/* Dark under the light dots, so they show on any waveform or picture. */}
			<path d={paths.others + paths.bars} vectorEffect="non-scaling-stroke" className="stroke-black/60" strokeWidth={6} />
			<path d={paths.others} vectorEffect="non-scaling-stroke" className="stroke-amber-200" strokeWidth={3.5} />
			<path d={paths.bars} vectorEffect="non-scaling-stroke" className="stroke-amber-400" strokeWidth={4.5} />
		</svg>
	);
});
