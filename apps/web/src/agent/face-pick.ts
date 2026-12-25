// A face of stickers (model3d/face-mask.ts) changed by hand: another sticker in one place, from a moment on, until the
// clip itself changes that place again. Blinks stay, and so does the mouth that opens with each word.
import { getElementKeyframes } from "@/animation";
import { FACE_FORWARD } from "@/model3d/blocky-character";
import type { OwnCharacter } from "@/model3d/own-character";
import type { TimelineElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { FEELINGS, type FeelingName } from "./acting/faces";
import { upsertAgentKeyframe } from "./compound-content";
import { motionClip } from "./motion-clip";

/** What a character has to wear. `rest`: the part of the mouth that is there when no other is. */
export type Stickers = { eyes: NonNullable<OwnCharacter["stickers"]>["eyes"]; extras: readonly string[]; mouths: readonly string[]; rest?: string };
export type FacePlace = "eyeR" | "eyeL" | "mouth" | `extra:${string}`;

/** The eye at rest, the mouth of a face without one of its own, and an extra that is not worn. */
export const OPEN = "open", NONE = "";
const ON = "on", TALK = "talk", CLOSED = "closed";
/** A blink is no longer than this, in seconds. */
const BLINK = 0.16;

/** What a character has to wear, or null for a face without stickers. */
export const stickersOfCharacter = ({ stickers, joints, rest }: Pick<OwnCharacter, "stickers" | "joints" | "rest">): Stickers | null => stickers ? { eyes: stickers.eyes, extras: stickers.extras, mouths: [...joints].flatMap((name) => (name.startsWith("Mouth_") ? [name.slice(6)] : [])), ...(rest && { rest }) } : null;

/** The looks of a place, the one at rest first. */
export function looksOf(place: FacePlace, { eyes, mouths, rest }: Stickers): string[] {
	if (place.startsWith("extra:")) return [NONE, ON];
	if (place !== "mouth") return [OPEN, ...Object.keys(eyes)];
	const resting = rest?.slice(6) ?? NONE;
	return [resting, ...mouths.filter((mouth) => mouth !== resting)];
}

type Clip = { valueAt: (path: string, time: number) => unknown };
/** What shows a look: a part that comes out of the head, or one that is shown and hidden. */
type Switch = { path: string; on: number | boolean; off: number | boolean };
const out = (part: string): Switch => ({ path: `part.${part}.positionZ`, on: FACE_FORWARD, off: 0 }), seen = (part: string): Switch => ({ path: `part.${part}.visible`, on: true, off: false });

/** What shows each look of a place; the looks at rest have a part only where the character does. */
function switches(place: FacePlace, own: Stickers): { of: Switch; shows: (look: string) => boolean }[] {
	if (place.startsWith("extra:")) return [{ of: out(`Extra_${place.slice(6)}`), shows: (look) => look === ON }];
	const [resting, ...others] = looksOf(place, own);
	if (place === "mouth") return [...(own.rest ? [{ of: seen(own.rest), shows: (look: string) => look === resting }] : []), ...others.map((each) => ({ of: out(`Mouth_${each}`), shows: (look: string) => look === each }))];
	const side = place.slice(3), pupil = (look: string) => (look === OPEN ? "rest" : own.eyes[look]);
	return [
		{ of: seen(`Eye${side}`), shows: (look) => look === OPEN }, { of: seen(`Pupil${side}`), shows: (look) => pupil(look) === "rest" },
		...others.flatMap((each) => [{ of: out(`Eye${side}_${each}`), shows: (look: string) => look === each }, ...(own.eyes[each] === "own" ? [{ of: seen(`Pupil${side}_${each}`), shows: (look: string) => look === each }] : [])]),
	];
}

const isOut = (value: unknown) => typeof value === "number" && value > FACE_FORWARD / 2;
function lookAt(place: FacePlace, own: Stickers, clip: Clip, time: number): string {
	if (place === "mouth" && isOut(clip.valueAt("part.Mouth.positionZ", time))) return TALK;
	const [resting, ...others] = looksOf(place, own), part = (look: string) => (place === "mouth" ? `Mouth_${look}` : place.startsWith("extra:") ? `Extra_${place.slice(6)}` : `Eye${place.slice(3)}_${look}`);
	return others.find((look) => isOut(clip.valueAt(`part.${part(look)}.positionZ`, time))) ?? resting;
}

type Step = { time: number; look: string; /** A blink, or a word. */ passes: boolean };
/** Each change of a place, in order, from the start of the clip. */
function stepsOf(element: TimelineElement, place: FacePlace, own: Stickers, also: readonly number[] = []): Step[] {
	const clip = motionClip(element), paths = new Set([...switches(place, own).map(({ of }) => of.path), ...(place === "mouth" ? ["part.Mouth.positionZ"] : [])]);
	const times = [...new Set([0, ...also, ...getElementKeyframes({ animations: element.animations }).flatMap(({ propertyPath, time }) => (paths.has(propertyPath) ? [time / TICKS_PER_SECOND] : []))])].sort((a, b) => a - b);
	const steps = times.map((time) => ({ time, look: lookAt(place, own, clip, time + 1e-4) }));
	return steps.map(({ time, look }, i) => {
		const begins = steps.slice(0, i + 1).findLastIndex((each) => each.look !== look) + 1, next = steps.slice(i).find((each) => each.look !== look);
		return { time, look, passes: look === TALK || (look === CLOSED && place !== "mouth" && !!next && next.time - steps[begins].time <= BLINK) };
	});
}
const worn = (steps: readonly Step[], time: number, resting: string): string => (steps.findLast((each) => each.time <= time + 1e-4 && !each.passes) ?? steps.find(({ passes }) => !passes))?.look ?? resting;

/** What a clip has in a place, to be asked for any moment; behind a blink or a word, the sticker that comes back. */
export function wearing(element: TimelineElement, place: FacePlace, own: Stickers): (time: number) => string {
	const steps = stepsOf(element, place, own), [resting] = looksOf(place, own);
	return (time) => worn(steps, time, resting);
}

/** The clip with another sticker in a place from `from` (in seconds of the clip) until its next change. */
export function pickSticker<T extends TimelineElement>(element: T, place: FacePlace, look: string, own: Stickers, from: number): T {
	const resting = looksOf(place, own)[0], steps = stepsOf(element, place, own, [from]), before = worn(steps, from, resting);
	if (before === look) return element;
	const first = steps.findIndex(({ time }) => time >= from - 1e-4), next = steps.findIndex(({ passes, look: each }, i) => i >= first && !passes && each !== before);
	// The step after the last one is written too: what this puts on has to come off there.
	const changed = steps.slice(first, next < 0 ? undefined : next + 1).map((step) => ({ ...step, look: step.passes ? (step.look === CLOSED && own.eyes[look] === "none" ? look : step.look) : step.look === before ? look : step.look }));
	const keyed = new Set(getElementKeyframes({ animations: element.animations }).map(({ propertyPath }) => propertyPath)), start = motionClip(element);
	const set = (clip: T, propertyPath: string, time: number, value: number | boolean): T => upsertAgentKeyframe(clip, { propertyPath, time, value: value as number, interpolation: "hold" }, { strict: true });
	let clip = element;
	for (const { of, shows } of switches(place, own)) {
		const wanted = changed.map(({ time, look: each }) => ({ time, on: shows(each) })), was = (time: number) => { const value = lookAt(place, own, start, time + 1e-4); return shows(value); };
		if (wanted.every(({ time, on }) => on === was(time))) continue;
		// Before its first key a part is as that key says.
		if (from > 0 && !start.keyTimes(of.path).some((time) => time <= from + 1e-4)) clip = set(clip, of.path, 0, was(0) ? of.on : of.off);
		for (const { time, on } of wanted) clip = set(clip, of.path, time, on ? of.on : of.off);
	}
	// A pupil that goes with this eye only comes out with it, and wanders as the other one does.
	const pupil = place.startsWith("eye") && own.eyes[look] === "own" ? `Pupil${place.slice(3)}` : undefined;
	if (pupil && !keyed.has(`part.${pupil}_${look}.positionZ`)) for (const axis of ["X", "Y", "Z"] as const) {
		const path = `part.${pupil}.position${axis}`, more = axis === "Z" ? FACE_FORWARD : 0, times = getElementKeyframes({ animations: element.animations }).filter(({ propertyPath }) => propertyPath === path).map(({ time }) => time / TICKS_PER_SECOND);
		for (const time of times.length ? times : more ? [0] : []) clip = set(clip, `part.${pupil}_${look}.position${axis}`, time, start.valueAt(path, time) + more);
	}
	return clip;
}

/** The looks of a feeling: what the eyes and the mouth wear for it. */
export function feelingLooks(feeling: FeelingName, own: Stickers): { eyes: string; mouth: string } {
	const { mouths, eyes = [] } = FEELINGS[feeling] as { mouths: readonly string[]; eyes?: readonly string[] }, all = looksOf("mouth", own);
	return { eyes: eyes.find((look) => Object.hasOwn(own.eyes, look)) ?? OPEN, mouth: mouths.flatMap((name) => all.find((each) => each.toLowerCase() === name.toLowerCase()) ?? [])[0] ?? all[0] };
}

/** The clip with a whole feeling on the face from `from` on: both eyes, the mouth and the brows. */
export function pickFeeling<T extends TimelineElement>(element: T, feeling: FeelingName, own: Stickers, from: number): T {
	const { eyes, mouth } = feelingLooks(feeling, own), { tilt, one } = FEELINGS[feeling] as { tilt: number; one?: boolean };
	let clip = pickSticker(pickSticker(pickSticker(element, "eyeR", eyes, own, from), "eyeL", eyes, own, from), "mouth", mouth, own, from);
	for (const [side, sign] of [["R", -1], ["L", 1]] as const) {
		const propertyPath = `part.Eyebrow${side}.rotationZ`, was = motionClip(clip).valueAt(propertyPath, from), to = Math.min(from + 0.15, clip.duration / TICKS_PER_SECOND);
		if (from > 0) clip = upsertAgentKeyframe(clip, { propertyPath, time: from, value: was, interpolation: "linear" }, { strict: true });
		clip = upsertAgentKeyframe(clip, { propertyPath, time: from > 0 ? to : 0, value: one && side === "L" ? 0 : tilt * sign, interpolation: "linear" }, { strict: true });
	}
	return clip;
}
