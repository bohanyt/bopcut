// Ready-made motions for a character's parts: a `motion` draft op becomes ordinary keyframes on the
// clip's part channels (`part.<node>.<channel>`), so everything stays editable. The parts default to a
// blocky character's (see model3d/blocky-character): Character (the whole figure), Body, Head, ArmR,
// ArmL, LegR, LegL, with R and L the character's own right and left; `parts` renames them for another rig.
// Every motion starts and ends at rest, so motions in a row join cleanly.
import type { AgentEasing, AgentKeyframe } from "./elements";

export const MOTIONS = ["wave", "nod", "walk", "jump", "talk"] as const;
export type MotionName = (typeof MOTIONS)[number];
export const LIMBS = ["character", "body", "head", "armR", "armL", "legR", "legL"] as const;
export type Limb = (typeof LIMBS)[number];

export type MotionOp = {
	op: "motion";
	match: unknown;
	motion: MotionName;
	/** Seconds into the clip (default 0). */
	start?: number;
	/** Seconds (default: the motion's own length). */
	duration?: number;
	/** How big the moves are (1 = default, 0..3). */
	intensity?: number;
	/** How fast (1 = default, 0.25..4). */
	speed?: number;
	/** `wave` with the left arm instead of the right. */
	side?: "right" | "left";
	/** The rig's node names, when they are not the blocky character's. */
	parts?: Partial<Record<Limb, string>>;
	/** `talk` on a voice: the clip whose words (with their timings) the character speaks. */
	voice?: unknown;
};

/** A spoken word, in seconds relative to the character's clip. */
export type SpokenWord = { start: number; end: number };

const DEFAULT_PARTS: Record<Limb, string> = { character: "Character", body: "Body", head: "Head", armR: "ArmR", armL: "ArmL", legR: "LegR", legL: "LegL" };
const DEFAULT_DURATION: Record<MotionName, number> = { wave: 2, nod: 1, walk: 2, jump: 1, talk: 2 };

const round = (value: number) => Math.round(value * 1000) / 1000;

/** The keyframes of a motion, in seconds relative to the clip. Throws for a motion or option it does not know. */
export function motionKeyframes(op: Omit<MotionOp, "op" | "match" | "voice"> & { words?: SpokenWord[] }): AgentKeyframe[] {
	if (!MOTIONS.includes(op.motion)) throw new Error(`motion must be one of ${MOTIONS.join(", ")}`);
	if (op.words && op.motion !== "talk") throw new Error("only talk follows a voice");
	const words = op.words ? [...op.words].filter((word) => word.end > word.start && word.end > 0).sort((a, b) => a.start - b.start) : undefined;
	if (op.words && !words?.length) throw new Error("the voice has no words in this window");
	const start = op.start ?? (words ? Math.max(0, words[0].start - 0.1) : 0);
	const duration = op.duration ?? (words ? words.at(-1)!.end + 0.2 - start : DEFAULT_DURATION[op.motion]);
	const intensity = op.intensity ?? 1;
	const speed = op.speed ?? 1;
	if (!(start >= 0) || !Number.isFinite(start)) throw new Error("motion start must be 0 or more seconds");
	if (!(duration > 0 && duration <= (words ? 600 : 60))) throw new Error(`motion duration must be more than 0 and at most ${words ? 600 : 60} seconds`);
	if (!(intensity >= 0 && intensity <= 3)) throw new Error("motion intensity must be 0 to 3");
	if (!(speed >= 0.25 && speed <= 4)) throw new Error("motion speed must be 0.25 to 4");
	for (const [limb, name] of Object.entries(op.parts ?? {})) {
		if (!LIMBS.includes(limb as Limb)) throw new Error(`motion parts: unknown limb ${limb} (use ${LIMBS.join(", ")})`);
		if (typeof name !== "string" || !name || /[.\s:/[\]]/.test(name)) throw new Error(`motion parts: ${limb} must be a node name`);
	}
	const part = { ...DEFAULT_PARTS, ...op.parts };
	const end = start + duration;
	const keys: AgentKeyframe[] = [];
	const key = (limb: Limb, channel: string, time: number, value: number, easing: AgentEasing = "ease-in-out") => {
		keys.push({ path: `part.${part[limb]}.${channel}`, time: round(Math.min(end, Math.max(start, time))), value: round(value), easing });
	};
	/** Beats of `period` seconds from the start to the end. */
	const beats = (period: number) => {
		const times: number[] = [];
		for (let t = start; t < end - 1e-6; t += period / speed) times.push(t);
		return times;
	};

	switch (op.motion) {
		case "wave": {
			// The arm swings up and out to the side, waves at the top, and comes back down.
			const arm: Limb = op.side === "left" ? "armL" : "armR";
			const sign = op.side === "left" ? 1 : -1;
			const up = 150 * Math.min(1, intensity) * sign;
			const swing = 30 * intensity * sign;
			const rise = Math.min(0.35, duration / 4);
			key(arm, "rotationZ", start, 0);
			key(arm, "rotationZ", start + rise, up, "out-back");
			let high = true;
			for (const t of beats(0.25).slice(1)) {
				if (t <= start + rise || t >= end - rise) continue;
				key(arm, "rotationZ", t, high ? up + swing : up);
				high = !high;
			}
			key(arm, "rotationZ", end - rise, up);
			key(arm, "rotationZ", end, 0);
			key("head", "rotationZ", start, 0);
			key("head", "rotationZ", start + rise, -8 * intensity * sign);
			key("head", "rotationZ", end - rise, -8 * intensity * sign);
			key("head", "rotationZ", end, 0);
			break;
		}
		case "nod": {
			key("head", "rotationX", start, 0);
			let down = true;
			for (const t of beats(0.22).slice(1)) {
				key("head", "rotationX", t, down ? 16 * intensity : 0);
				down = !down;
			}
			key("head", "rotationX", end, 0);
			break;
		}
		case "walk": {
			// Legs swing opposite each other, arms opposite the legs; the figure bobs at each stride.
			const swing = 30 * intensity;
			const pattern = [0, 1, 0, -1];
			beats(0.15).forEach((t, i) => {
				const phase = pattern[i % 4];
				key("legR", "rotationX", t, swing * phase);
				key("legL", "rotationX", t, -swing * phase);
				key("armR", "rotationX", t, -0.8 * swing * phase);
				key("armL", "rotationX", t, 0.8 * swing * phase);
				key("character", "positionY", t, phase === 0 ? 0.04 * intensity : 0);
			});
			for (const limb of ["legR", "legL", "armR", "armL"] as const) key(limb, "rotationX", end, 0);
			key("character", "positionY", end, 0);
			break;
		}
		case "jump": {
			// Crouch, spring up with the arms thrown up, come down, settle.
			const at = (share: number) => start + duration * share;
			key("character", "positionY", start, 0);
			key("character", "positionY", at(0.15), -0.06 * intensity, "ease-out");
			key("character", "positionY", at(0.45), 0.6 * intensity, "ease-out");
			key("character", "positionY", at(0.8), 0, "ease-in");
			key("character", "positionY", end, 0);
			for (const [arm, sign] of [["armR", -1], ["armL", 1]] as const) {
				key(arm, "rotationZ", start, 0);
				key(arm, "rotationZ", at(0.15), 20 * sign * intensity);
				key(arm, "rotationZ", at(0.45), 160 * sign * Math.min(1, intensity), "ease-out");
				key(arm, "rotationZ", at(0.8), 30 * sign * intensity);
				key(arm, "rotationZ", end, 0, "out-back");
			}
			for (const [leg, sign] of [["legR", 1], ["legL", -1]] as const) {
				key(leg, "rotationX", start, 0);
				key(leg, "rotationX", at(0.45), 12 * sign * intensity);
				key(leg, "rotationX", at(0.8), 0);
			}
			break;
		}
		case "talk": {
			if (words) {
				// On the voice: a nod on each word (bigger for long words), still in the pauses, a glance aside
				// now and then, and a hand that opens each phrase.
				const inWindow = words.filter((word) => word.start >= start - 1e-6 && word.start < end);
				key("head", "rotationX", start, 0);
				key("head", "rotationY", start, 0);
				key("armR", "rotationX", start, 0);
				inWindow.forEach((word, i) => {
					const previous = inWindow[i - 1];
					const next = inWindow[i + 1];
					const phrase = !previous || word.start - previous.end > 0.45;
					if (previous && phrase) {
						key("head", "rotationX", previous.end + 0.12, 0);
						key("armR", "rotationX", previous.end + 0.15, 0);
					}
					const long = word.end - word.start > 0.35;
					key("head", "rotationX", word.start, (i % 2 ? 4 : 7) * intensity * (long ? 1.3 : 1), "ease-out");
					key("head", "rotationX", Math.min(word.end, next?.start ?? word.end), 1.5 * intensity);
					if (i % 4 === 3) key("head", "rotationY", word.start, (i % 8 === 3 ? 5 : -5) * intensity);
					if (phrase) key("armR", "rotationX", word.start + 0.05, -25 * intensity, "out-back");
				});
				const last = inWindow.at(-1);
				if (last) {
					key("head", "rotationX", Math.min(end, last.end + 0.12), 0);
					key("armR", "rotationX", Math.min(end, last.end + 0.15), 0);
				}
				key("head", "rotationX", end, 0);
				key("head", "rotationY", end, 0);
				key("armR", "rotationX", end, 0);
				break;
			}
			// Small head bobs and turns on a speaking rhythm, and a hand that moves now and then.
			key("head", "rotationX", start, 0);
			key("head", "rotationY", start, 0);
			beats(0.18).slice(1).forEach((t, i) => {
				key("head", "rotationX", t, (i % 2 ? 2 : 6) * intensity);
				if (i % 3 === 0) key("head", "rotationY", t, (i % 2 ? -5 : 5) * intensity);
			});
			key("head", "rotationX", end, 0);
			key("head", "rotationY", end, 0);
			key("armR", "rotationX", start, 0);
			key("armR", "rotationX", start + duration * 0.3, -25 * intensity);
			key("armR", "rotationX", start + duration * 0.7, -10 * intensity);
			key("armR", "rotationX", end, 0);
			break;
		}
	}
	return keys;
}
