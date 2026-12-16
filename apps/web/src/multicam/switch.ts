// Switching a multicam clip between its angles at given times (#1816): where its pieces are cut, which ones
// become one again, and what shows once a recording ends (pure).
import type { FrameRate } from "opencut-wasm";
import type { ElementRef, SceneTracks, TimelineElement, TimelineTrack, TScene } from "@/timeline";
import { followClipLinks } from "@/timeline/caption-link";
import { frameTicksOf } from "@/timeline/cuts";
import { changedHumanFields, equalHumanValue, withHumanFields } from "@/timeline/human-fields";
import { isLockedElement } from "@/timeline/lock";
import { splitElementAt } from "@/timeline/split";
import type { CompoundElement } from "@/timeline/types";
import { mediaTime } from "@/wasm";
import { angleOf, angleTracks, isMulticamScene, partsWithoutPicture } from "./angles";

/** From `time` (ticks, on a frame) on, angle `number` shows. */
export type AngleCut = { time: number; number: number };
/** Where a recording had stopped before the next cut: angle `back` shows from `time` on instead of `number`. */
export type EndedAngle = { time: number; number: number; back: number };

type Span = { start: number; end: number; number: number };

const endOf = ({ startTime, duration }: TimelineElement) => startTime + duration;
const tracksOf = ({ overlay, main, audio }: SceneTracks): TimelineTrack[] => [...overlay, main, ...audio];
/** What a piece has besides its place: two pieces that differ in it do not become one. */
const lookOf = ({ id: _id, agentId: _agentId, humanFields: _humanFields, name: _name, startTime: _start, duration: _duration, trimStart: _from, trimEnd: _to, angle: _angle, ...look }: CompoundElement) => look;

/** The clips that another one leads into, follows or is attached to: they stay clips of their own. */
function referredIn(tracks: SceneTracks): Set<string> {
	return new Set(tracksOf(tracks).flatMap((track) => (track.elements as TimelineElement[]).flatMap((element) =>
		[element.transitionOf, element.transitionFrom, element.captionOf, ...(element.attachedTo?.to ?? [])].filter((id) => id !== undefined))));
}

/** The piece of a multicam clip that shows at `time`: the uppermost one. */
export function pieceAt({ tracks, scenes, time }: { tracks: SceneTracks; scenes: readonly TScene[]; time: number }): { ref: ElementRef; piece: CompoundElement; scene: TScene; locked: boolean } | null {
	for (const track of [...tracks.overlay, tracks.main]) {
		if ("hidden" in track && track.hidden) continue;
		for (const element of track.elements as TimelineElement[]) {
			if (element.type !== "compound" || element.hidden || element.startTime > time || endOf(element) <= time) continue;
			const scene = scenes.find(({ id }) => id === element.sceneId);
			if (scene && isMulticamScene(scene)) return { ref: { trackId: track.id, elementId: element.id }, piece: element, scene, locked: isLockedElement(track, element) };
		}
	}
	return null;
}

/** The piece of a multicam clip nearest to `time`, when none shows there. */
export function nearestPiece({ tracks, scenes, time }: { tracks: SceneTracks; scenes: readonly TScene[]; time: number }): ReturnType<typeof pieceAt> {
	const starts = [...tracks.overlay, tracks.main].flatMap((track) => (track.elements as TimelineElement[]).filter(({ type }) => type === "compound").flatMap((element) => [element.startTime, endOf(element) - 1]))
		.sort((a, b) => Math.abs(a - time) - Math.abs(b - time));
	for (const at of starts) {
		const found = pieceAt({ tracks, scenes, time: at });
		if (found) return found;
	}
	return null;
}

/** Whether an angle has a picture at `time` of the timeline, for a piece that plays there. */
export function hasPictureAt(scene: TScene, piece: CompoundElement, number: number, time: number): boolean {
	const angle = angleTracks(scene)[number - 1];
	return !!angle && partsWithoutPicture(scene, { angle: angle.id, trimStart: mediaTime({ ticks: piece.trimStart + time - piece.startTime }), duration: mediaTime({ ticks: 1 }) }).length === 0;
}

/**
 * The end of what one choice of an angle shows, from the piece it is in: the next cut that is not there only
 * because the recording stops. Another angle stands in there (see `switchAngles`) until it goes on, and a new
 * choice takes the place of all of that.
 */
export function choiceEnd({ tracks, scene, trackId, piece, fps }: { tracks: SceneTracks; scene: TScene; trackId: string; piece: CompoundElement; fps: FrameRate }): number {
	const track = [...tracks.overlay, tracks.main].find(({ id }) => id === trackId);
	const pieces = (track?.elements as TimelineElement[] | undefined)?.filter((element): element is CompoundElement => element.type === "compound" && element.sceneId === scene.id) ?? [];
	const frame = Math.round(frameTicksOf(fps));
	const chosen = angleOf(scene, piece)!;
	const stopped = (angle: string, from: number) => partsWithoutPicture(scene, { angle, trimStart: mediaTime({ ticks: from }), duration: mediaTime({ ticks: frame }) }).length > 0;
	const before = pieces.find((each) => endOf(each) === piece.startTime);
	const inOrder = [...(before ? [angleOf(scene, before)!.number] : []), ...angleTracks(scene).map((_, index) => index + 1)];
	const standsInAt = (from: number) => inOrder.find((number) => !stopped(angleTracks(scene)[number - 1].id, from));
	let last = piece;
	for (;;) {
		const at = last.trimStart + last.duration;
		const next = pieces.find(({ startTime, trimStart }) => startTime === endOf(last) && trimStart === at);
		if (!track || !next || isLockedElement(track, next)) break;
		const number = angleOf(scene, next)!.number;
		const stands = number !== chosen.number && angleOf(scene, last)!.number === chosen.number && stopped(chosen.track.id, at) && number === standsInAt(at);
		const goesOn = number === chosen.number && last !== piece && angleOf(scene, last)!.number !== number && stopped(chosen.track.id, at - frame);
		if (!stands && !goesOn) break;
		last = next;
	}
	return endOf(last);
}

/**
 * Pieces of the clip `sceneId` with these angles from each time on, until `to`. A piece is cut where its angle
 * changes, and pieces that go on from each other and show the same become one again, both between the first
 * time and `to`. Where an angle was not recorded, the angle before it comes back (or another, when that one has
 * no picture there either). `whole`: without
 * that, so the part that was not recorded stays empty.
 */
export function switchAngles({ tracks, scenes, sceneId, trackId, cuts, to, fps, newId, whole = false, person = false, agentIdFor = () => undefined, keeps = () => false }: {
	tracks: SceneTracks; scenes: readonly TScene[]; sceneId: string;
	/** Only pieces on this track. */
	trackId?: string;
	/** In order of time. */
	cuts: readonly AngleCut[];
	to: number; fps: FrameRate; newId: () => string; whole?: boolean;
	/** The person does it: what it changes on an agent's piece is marked as theirs. */
	person?: boolean;
	/** The agentId of a new piece split off one that has one. */
	agentIdFor?: (agentId: string) => string | undefined;
	/** Pieces whose angle stays as it is. */
	keeps?: (piece: CompoundElement) => boolean;
}): { tracks: SceneTracks; ended: EndedAngle[]; pieces: { id: string; from: string }[] } {
	const scene = scenes.find(({ id }) => id === sceneId);
	const angles = scene ? angleTracks(scene) : [];
	const [first] = cuts;
	if (!scene || angles.length === 0 || !first) return { tracks, ended: [], pieces: [] };
	const frame = frameTicksOf(fps);
	const referred = referredIn(tracks);
	const ended: EndedAngle[] = [];
	const made: { id: string; from: string }[] = [];
	const numberOf = (piece: CompoundElement) => angleOf(scene, piece)!.number;

	/** Whether `after` goes on where `before` ends, in the timeline and in the recordings, and looks the same. */
	const goesOn = (track: TimelineTrack, before: CompoundElement, after: CompoundElement) => endOf(before) === after.startTime && before.trimStart + before.duration === after.trimStart
		&& !before.animations && !after.animations && !referred.has(after.id) && !isLockedElement(track, before) && !isLockedElement(track, after)
		&& keeps(before) === keeps(after) && equalHumanValue(lookOf(before), lookOf(after));

	/** What shows from `start` to `end` of a run of pieces, with the new angles in place. */
	const spansOf = (run: readonly CompoundElement[]): Span[] => {
		const [head] = run;
		const spans: Span[] = run.map((piece) => ({ start: piece.startTime, end: endOf(piece), number: numberOf(piece) }));
		const [runStart, runEnd] = [head.startTime, spans.at(-1)!.end];
		const shownAt = (time: number) => spans.findLast(({ start }) => start <= time)!.number;
		const put = (start: number, end: number, number: number) => {
			const kept = spans.flatMap((span): Span[] => [
				...(span.start < start ? [{ ...span, end: Math.min(span.end, start) }] : []),
				...(span.end > end ? [{ ...span, start: Math.max(span.start, end) }] : []),
			]);
			spans.splice(0, spans.length, ...[...kept, { start, end, number }].sort((a, b) => a.start - b.start));
		};
		let before = shownAt(Math.max(runStart, first.time - 1));
		for (const [index, { time, number }] of cuts.entries()) {
			const start = Math.max(runStart, time);
			const end = Math.min(runEnd, to, cuts[index + 1]?.time ?? to);
			if (end <= start) {
				// A cut in a part that was taken out, or past this run: what it shows goes on in the next one.
				if (time <= runStart) before = number;
				continue;
			}
			const at = (when: number) => mediaTime({ ticks: head.trimStart + when - runStart });
			put(start, end, number);
			const gaps = whole ? [] : partsWithoutPicture(scene, { angle: angles[number - 1].id, trimStart: at(start), duration: mediaTime({ ticks: end - start }) });
			for (const gap of gaps) {
				const from = Math.round(start + Math.floor(gap.from / frame + 1e-6) * frame);
				const until = Math.min(end, Math.round(start + Math.ceil(gap.to / frame - 1e-6) * frame));
				const seen = (angle: number) => partsWithoutPicture(scene, { angle: angles[angle - 1].id, trimStart: at(from), duration: mediaTime({ ticks: 1 }) }).length === 0;
				const back = [before, ...angles.map((_, other) => other + 1)].find(seen) ?? before;
				put(from, until, back);
				ended.push({ time: from, number, back });
			}
			before = number;
		}
		// Cuts between the same angle go, unless they lie outside the part that is switched.
		return spans.reduce<Span[]>((out, span) => {
			const last = out.at(-1);
			if (last && last.number === span.number && span.start >= first.time && span.start <= to) last.end = span.end;
			else out.push({ ...span });
			return out;
		}, []);
	};

	const changeRun = (run: CompoundElement[]): CompoundElement[] => {
		const [head] = run;
		if (endOf(run.at(-1)!) < first.time || head.startTime >= to || keeps(head)) return run;
		const spans = spansOf(run);
		if (spans.length === run.length && spans.every(({ start, number }, index) => start === run[index].startTime && number === numberOf(run[index]))) return run;
		const last = run.at(-1)!;
		let rest: CompoundElement = run.length === 1 ? head : { ...head, duration: mediaTime({ ticks: endOf(last) - head.startTime }), trimEnd: last.trimEnd };
		const byStart = new Map(run.map((piece) => [piece.startTime as number, piece]));
		return spans.map(({ start, end, number }) => {
			let part = rest;
			if (end < endOf(rest)) {
				const split = splitElementAt({ element: rest, splitTime: mediaTime({ ticks: end }), rightId: newId() })!;
				[part, rest] = [split.left as CompoundElement, split.right as CompoundElement];
			}
			// A piece that still starts where it did is the same clip.
			const own = byStart.get(start);
			const source = own ?? run.findLast(({ startTime }) => startTime <= start)!;
			if (!own) made.push({ id: part.id, from: source.id });
			const { agentId: _agentId, humanFields: _humanFields, ...plain } = part;
			const agentId = own ? own.agentId : source.agentId && (agentIdFor(source.agentId) ?? part.id);
			const piece: CompoundElement = {
				...plain, name: source.name, id: own?.id ?? part.id, ...(agentId && { agentId }), ...(source.humanFields && { humanFields: source.humanFields }),
				// A number that shows already keeps its name on the piece (none is angle 1).
				angle: own && numberOf(own) === number ? own.angle : angles[number - 1].id,
			};
			return person ? withHumanFields(piece, [...(source.humanFields ?? []), ...changedHumanFields(source, piece).filter((field) => ["start", "duration", "trimStart", "angle"].includes(field))]) : piece;
		});
	};

	let changed = false;
	const change = <TTrack extends TimelineTrack>(track: TTrack): TTrack => {
		if (track.type === "audio" || (trackId !== undefined && track.id !== trackId)) return track;
		const pieces = (track.elements as TimelineElement[]).filter((element): element is CompoundElement => element.type === "compound" && element.sceneId === sceneId).sort((a, b) => a.startTime - b.startTime);
		const runs = pieces.reduce<CompoundElement[][]>((out, piece) => {
			const run = out.at(-1);
			if (run && goesOn(track, run.at(-1)!, piece)) run.push(piece);
			else out.push([piece]);
			return out;
		}, []);
		const results = new Map(runs.map((run) => [run[0].id, { run, after: changeRun(run) }]));
		if ([...results.values()].every(({ run, after }) => run === after)) return track;
		changed = true;
		const gone = new Set(runs.flatMap((run) => run.slice(1).map(({ id }) => id)));
		return { ...track, elements: (track.elements as TimelineElement[]).flatMap((element) => (gone.has(element.id) ? [] : results.get(element.id)?.after ?? [element])) } as TTrack;
	};
	const after: SceneTracks = { ...tracks, overlay: tracks.overlay.map(change), main: change(tracks.main) };
	return { tracks: changed ? followClipLinks({ before: tracks, after }) : tracks, ended, pieces: made };
}
