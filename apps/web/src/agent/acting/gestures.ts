// The gestures of a blocky character by name: what each does to the body (see body.ts), and to the face.
import { FACE_FORWARD } from "@/model3d/blocky-character";
import type { Body, Pose } from "./body";
import { CARRY, SIT } from "./body";

/** `hands`: it needs the arms, so two at once cannot be. `length`: seconds, when no end is given. `stays`: it holds until something else. */
type Gesture = { what: string; hands?: boolean; length: number; stays?: boolean; act: (body: Body, from: number, to: number, words: readonly number[], carries: boolean) => void };

const every = (from: number, to: number, step: number) => Array.from({ length: Math.max(0, Math.ceil((to - from) / step - 1e-6)) }, (_, i) => from + i * step);
const crouch: Pose = { chest: [14, 0, 0], legR: [-24, 0, -3], legL: [-24, 0, 3], shinR: [48, 0, 0], shinL: [48, 0, 0] };
/** Hops with this pose in the air. */
function hops(body: Body, from: number, to: number, height: number, air: Pose): void {
	const starts = every(from, Math.max(to - 0.3, from + 0.05), 0.56);
	for (const at of starts) {
		body.hop(at, height, 0.42);
		body.pose(at - 0.1, { ...crouch, armR: [28, 0, -14], armL: [28, 0, 14], foreR: [-30, 0, 0], foreL: [-30, 0, 0] });
		body.pose(at + 0.03, { chest: [-8, 0, 0], head: [-8, 0, 0], legR: [8, 0, -4], legL: [-14, 0, 4], shinR: [10, 0, 0], shinL: [34, 0, 0], ...air });
		body.pose(at + 0.39, { chest: [9, 0, 0], head: [4, 0, 0], legR: [-14, 0, -3], legL: [-14, 0, 3], shinR: [28, 0, 0], shinL: [28, 0, 0] });
	}
	body.back(Math.max(to, starts[starts.length - 1] + 0.5));
}
const holds = (what: string, pose: Pose, hands = true): Gesture => ({ what, hands, length: 0.6, stays: true, act: (body, from) => body.settle(from, pose) });
/** Goes for a pose after winding up, and back at the end. */
const strikes = (what: string, windUp: Pose, pose: Pose, length: number): Gesture => ({ what, hands: true, length, act: (body, from, to) => { body.pose(from - 0.08, windUp); body.pose(from + 0.05, pose); body.back(to); } });

export const GESTURES = {
	nod: {
		what: "yes", length: 0.8,
		act: (body, from, to) => { for (const at of every(from, to - 0.1, 0.33)) { body.pose(at, { head: [18, 0, 0], chest: [4, 0, 0] }); body.pose(at + 0.15, { head: [-3, 0, 0], chest: [0, 0, 0] }); } body.back(to, "head", "chest"); },
	},
	"shake-head": {
		what: "no", length: 0.9,
		act: (body, from, to) => {
			every(from, to - 0.05, 0.17).forEach((at, i) => { const wide = (i % 2 ? -24 : 24) * (1 - (0.45 * (at - from)) / Math.max(0.1, to - from)); body.pose(at, { head: [3, wide, wide / -8], chest: [0, wide * -0.22, 0] }); });
			body.back(to, "head", "chest");
		},
	},
	shrug: strikes("does not know or care", { chest: [5, 0, 0] }, { armR: [-8, -28, -26], armL: [-8, 28, 26], foreR: [-88, 0, -24], foreL: [-88, 0, 24], chest: [-5, 0, 3], head: [5, 0, 13] }, 1.1),
	point: strikes("an arm straight ahead, at whoever they face", { armR: [-28, 0, -8], foreR: [-112, 0, 0], chest: [-4, -12, 0] }, { armR: [-86, 0, 3], foreR: [-3, 0, 0], chest: [8, 12, 0], head: [4, -6, 0] }, 1),
	wave: {
		what: "hello or bye", hands: true, length: 1.4,
		act: (body, from, to) => {
			body.pose(from, { armR: [-20, 0, -138], head: [0, 0, 8] });
			every(from + 0.12, to - 0.15, 0.17).forEach((at, i) => body.pose(at, { foreR: [-10, 0, i % 2 ? -40 : 14] }));
			body.back(to);
		},
	},
	shout: {
		what: "leans back and shouts, arms up", hands: true, length: 1.4,
		act: (body, from, to) => {
			body.pose(from - 0.12, { chest: [12, 0, 0], head: [12, 0, 0], armR: [20, 0, -18], armL: [20, 0, 18], foreR: [-95, 0, 0], foreL: [-95, 0, 0], shinR: [14, 0, 0], shinL: [14, 0, 0], legR: [-7, 0, -4], legL: [-7, 0, 4] });
			body.pose(from + 0.05, { chest: [-16, 0, 0], head: [-20, 0, 0], armR: [-118, 0, -48], armL: [-126, 0, 48], foreR: [-38, 0, 0], foreL: [-30, 0, 0], shinR: [0, 0, 0], shinL: [0, 0, 0], legR: [0, 0, -7], legL: [0, 0, 7] });
			every(from + 0.17, to - 0.15, 0.15).forEach((at, i) => {
				const side = i % 2 ? -1 : 1;
				body.pose(at, { head: [-18 + 4 * side, 7 * side, 3 * side], chest: [-14 + 3 * side, -5 * side, 0], armR: [-118 + 8 * side, 0, -48], foreR: [side > 0 ? -60 : -38, 0, 0], armL: [-126 - 8 * side, 0, 48], foreL: [side < 0 ? -52 : -30, 0, 0] });
			});
			body.back(to);
		},
	},
	angry: {
		what: "a hand on the hip, a finger stabbing at every word", hands: true, length: 1.5,
		act: (body, from, to, words) => {
			body.pose(from - 0.1, { armL: [12, 0, 42], foreL: [-20, 0, -92], chest: [-4, -10, 0], armR: [-40, 0, -6], foreR: [-105, 0, 0], legR: [-4, 0, -6], legL: [4, 0, 6] });
			let last = -9;
			for (const at of words.length > 1 ? words : every(from + 0.05, to, 0.28)) {
				if (at - last < 0.2) continue;
				last = at;
				body.pose(at - 0.05, { armR: [-74, -6, 2], foreR: [-8, 0, 0], chest: [11, 12, 0], head: [9, -6, 0] });
				body.pose(at + 0.11, { armR: [-50, 0, -4], foreR: [-84, 0, 0], chest: [4, 0, 0], head: [2, 0, 3] });
			}
			body.back(to);
		},
	},
	shocked: {
		what: "jumps with the hands at the head, and stays that way", hands: true, length: 0.8, stays: true,
		act: (body, from) => {
			body.pose(from - 0.06, { chest: [8, 0, 0], shinR: [16, 0, 0], shinL: [16, 0, 0], legR: [-8, 0, -2], legL: [-8, 0, 2] });
			body.pose(from + 0.04, { shinR: [0, 0, 0], shinL: [0, 0, 0], legR: [0, 0, -5], legL: [0, 0, 5] });
			body.settle(from + 0.04, { armR: [-128, 0, -34], armL: [-128, 0, 34], foreR: [-62, 0, 34], foreL: [-62, 0, -34], chest: [-9, 0, 0], head: [-8, 0, 0] });
			body.hop(from, 0.16, 0.3);
		},
	},
	jump: { what: "hops", hands: true, length: 0.6, act: (body, from, to) => hops(body, from, to, 0.3, { armR: [-30, 0, -30], armL: [-30, 0, 30], foreR: [-60, 0, 0], foreL: [-60, 0, 0] }) },
	cheer: { what: "jumps for joy, arms up", hands: true, length: 1.2, act: (body, from, to) => hops(body, from, to, 0.42, { armR: [-150, 0, -22], armL: [-150, 0, 22], foreR: [-24, 0, 0], foreL: [-24, 0, 0] }) },
	laugh: {
		what: "leans back, shoulders shaking", length: 1.4,
		act: (body, from, to) => { every(from, to - 0.1, 0.13).forEach((at, i) => body.pose(at, { chest: [i % 2 ? -14 : -8, 0, 0], head: [i % 2 ? -18 : -11, 0, 4] })); body.back(to, "chest", "head"); },
	},
	type: {
		what: "types on a keyboard", hands: true, length: 2,
		act: (body, from, to) => { every(from, to, 0.11).forEach((at, i) => { const side = i % 2 ? -9 : 9; body.pose(at, { armR: [-30, 8, 4], armL: [-30, -8, -4], foreR: [-58 - side, 0, 0], foreL: [-58 + side, 0, 0], head: [8, side / 4, 0] }); }); body.back(to); },
	},
	"hold-out": {
		what: "hands over what they hold, and stays", hands: true, length: 0.6, stays: true,
		act: (body, from) => { body.pose(from - 0.1, { armR: [-10, 0, -8], foreR: [-108, 0, 0], chest: [-6, -10, 0] }); body.settle(from + 0.05, { armR: [-72, 0, 4], foreR: [-14, 0, 0], chest: [7, 0, 0] }); },
	},
	"hold-up": {
		what: "lifts what they hold for all to see, and stays", hands: true, length: 0.6, stays: true,
		act: (body, from) => { body.pose(from - 0.06, { armR: [12, 0, -8], foreR: [-52, 0, 0], chest: [5, 0, 0] }); body.settle(from + 0.06, { armR: [-62, 0, -14], foreR: [-58, 0, 0] }); body.pose(from + 0.06, { chest: [-6, 0, 0], head: [-5, 0, 5] }); body.back(from + 0.4, "chest", "head"); },
	},
	"cross-arms": holds("arms crossed, and stays", { armR: [-109, 59, 64], foreR: [-50, 0, 0], armL: [-65, -66, -41], foreL: [-42, 0, 0], chest: [-6, 0, 0], head: [-5, 0, 6] }),
	"point-at-camera": holds("points at the viewer, and stays", { armR: [-86, 0, 4], foreR: [-2, 0, 0], armL: [12, 0, 42], foreL: [-20, 0, -92], chest: [4, 14, 0], head: [2, -10, 7] }),
	think: holds("a hand at the chin, and stays", { armR: [-50, 24, -4], foreR: [-122, 0, 0], armL: [-40, -40, -20], foreL: [-60, 0, 0], head: [6, -8, 6] }),
	"head-down": holds("sad or ashamed, and stays", { head: [28, 0, 0], chest: [10, 0, 0], armR: [4, 0, -7], armL: [4, 0, 7], foreR: [-10, 0, 0], foreL: [-10, 0, 0] }),
	"chin-up": holds("proud, and stays", { head: [-9, 0, 5], chest: [-7, 0, 0] }, false),
	relax: { what: "ends a pose that stays", hands: true, length: 0.4, act: (body, from, _to, _words, carries) => body.settle(from, { ...REST_ARMS, ...(carries && CARRY), chest: [0, 0, 0], head: [0, 0, 0] }) },
	sit: { what: "sits down, and stays", length: 0.6, stays: true, act: (body, from) => body.settle(from, SIT) },
	stand: { what: "stands up", length: 0.6, act: (body, from) => body.settle(from, { legR: [0, 0, -2], legL: [0, 0, 2], shinR: [0, 0, 0], shinL: [0, 0, 0], ...REST_ARMS }) },
} satisfies Record<string, Gesture>;
const REST_ARMS: Pose = { armR: [3, 0, -5], armL: [3, 0, 5], foreR: [-14, 0, 0], foreL: [-14, 0, 0] };
export type GestureName = keyof typeof GESTURES;
export const GESTURE_NAMES = Object.keys(GESTURES) as GestureName[];
export const gesture = (name: GestureName): Gesture => GESTURES[name];

/** Speaking: the head goes along with the words; a hand opens as the line begins, and again only in a long one. Hands that are busy stay. */
export function speak(body: Body, words: readonly number[], to: number, { hands }: { hands: boolean }): void {
	const phrases = words.filter((at, i) => i === 0 || at - words[i - 1] > 0.42 || i % 4 === 0);
	let handAt = -9;
	phrases.forEach((at, i) => {
		const size = 0.8 + 0.2 * ((i * 7 + 3) % 3), right = i % 2 === 0;
		if (hands && at - handAt > 2) {
			handAt = at;
			body.back(Math.min(to, at + 0.9), "armR", "armL", "foreR", "foreL");
			body.pose(at - 0.12, right ? { armR: [-22 * size, 12, -12], foreR: [-72 * size, 0, 0] } : { armL: [-20 * size, -12, 12], foreL: [-68 * size, 0, 0] });
		}
		body.pose(at - 0.05, { chest: [3.5, right ? -6 : 6, 0] });
	});
	words.forEach((at, i) => {
		body.pose(at - 0.06, { head: [i % 2 ? 3 : 7, i % 4 === 1 ? -5 : i % 4 === 3 ? 4 : 0, i % 3 ? -2 : 3] });
		body.back(at + 0.09, "head");
	});
	body.back(to, "head", "chest", ...(hands ? (["armR", "armL", "foreR", "foreL"] as const) : []));
}

/** The mouth opens on every word, wider when shouting. */
export function mouth(body: Body, words: readonly { start: number; end: number }[], wide: boolean): void {
	const show = (time: number, open: boolean) => body.set("part.Mouth.positionZ", time, open ? FACE_FORWARD : 0);
	show(0, false);
	body.set("part.Mouth.scale", 0, 1);
	words.forEach(({ start, end }, i) => {
		const next = words[i + 1]?.start ?? Number.POSITIVE_INFINITY, close = Math.min(start + 0.2, start + (Math.min(end, next) - start) * 0.62);
		if (wide) { body.set("part.Mouth.scale", start, 1.8); body.set("part.Mouth.scale", Math.max(close, start + 0.05), 1); }
		show(start, true);
		show(close, false);
		// A long word: once more.
		if (Math.min(end, next) - start > 0.42) { show(start + 0.27, true); show(Math.min(start + 0.4, next - 0.04), false); }
	});
}

export function brows(body: Body, from: number, to: number, tilt: number): void {
	for (const [part, sign] of [["BrowR", -1], ["BrowL", 1]] as const) {
		body.set(`part.${part}.positionZ`, 0, 0);
		body.set(`part.${part}.rotationZ`, from, tilt * sign);
		body.set(`part.${part}.positionZ`, from, FACE_FORWARD);
		body.set(`part.${part}.positionZ`, to, 0);
	}
}

export function blink(body: Body, seed: number): void {
	body.set("part.Eyelids.positionZ", 0, 0);
	for (let time = 0.9 + ((seed * 1.7) % 1.6), i = 0; time < body.length - 0.12; time += 2.1 + ((seed + i++) * 0.77) % 1.5) {
		body.set("part.Eyelids.positionZ", time, FACE_FORWARD);
		body.set("part.Eyelids.positionZ", time + 0.1, 0);
	}
}
