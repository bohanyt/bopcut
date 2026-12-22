// Ready-made motions for a character's parts: a `motion` draft op becomes ordinary keyframes on the
// clip's part channels (`part.<node>.<channel>`), so everything stays editable. The parts default to a
// blocky character's (see model3d/blocky-character): Character (the whole figure), Body, Head, ArmR,
// ArmL, LegR, LegL, with R and L the character's own right and left; `parts` renames them for another rig.
// Every motion starts and ends where the clip already has the part (at rest when nothing moved it), so motions in a
// row join cleanly and one can go on top of a pose. `idle` only fills the time nothing else moves.
import type { AgentEasing, AgentElement, AgentKeyframe } from "./elements";

export const MOTIONS = ["wave", "nod", "shake", "walk", "jump", "talk", "idle", "point", "shrug", "cheer"] as const;
export type MotionName = (typeof MOTIONS)[number];
export const LIMBS = ["character", "body", "head", "armR", "armL", "legR", "legL"] as const;
export type Limb = (typeof LIMBS)[number];

/** A motion of a clip, also in an added element's `motions`. */
export type AgentMotion = {
	motion: MotionName;
	/** Seconds into the clip (default 0). */
	start?: number;
	/** Seconds (default: the motion's own length). */
	duration?: number;
	/** How big the moves are (1 = default, 0..3). */
	intensity?: number;
	/** How fast (1 = default, 0.25..4). */
	speed?: number;
	/** `wave` and `point` with the left arm instead of the right. */
	side?: "right" | "left";
	/** `walk` there: the clip's place at the end, in pixels as in transform.positionX and transform.positionZ. */
	to?: { x?: number; z?: number };
	/** With `to`: false keeps the way the character faces; it turns to where it walks otherwise. */
	face?: boolean;
	/** The rig's node names, when they are not the blocky character's. */
	parts?: Partial<Record<Limb, string>>;
	/** `talk` on a voice: the clip whose words (with their timings) the character speaks. */
	voice?: unknown;
};
export type MotionOp = AgentMotion & { op: "motion"; match: unknown };

/** A spoken word, in seconds relative to the character's clip. */
export type SpokenWord = { start: number; end: number };

/** What the clip does already, so a motion goes on from there. */
export type MotionClip = {
	/** Seconds. */
	duration: number;
	/** The value of a property at a second of the clip. */
	valueAt: (path: string, time: number) => number;
	/** The seconds of a property's keyframes. */
	keyTimes: (path: string) => number[];
	/** 0 to 1: characters that idle side by side do not breathe in step. */
	seed: number;
};

export const DEFAULT_PARTS: Record<Limb, string> = { character: "Character", body: "Body", head: "Head", armR: "ArmR", armL: "ArmL", legR: "LegR", legL: "LegL" };
const DEFAULT_DURATION: Record<MotionName, number> = { wave: 2, nod: 1, walk: 2, jump: 1, talk: 2, shake: 0.8, idle: 4, point: 1.5, shrug: 1.2, cheer: 1.6 };

/** An arm raised further than this is posed (it holds something, say): walking, jumping and talking leave it alone. */
const POSED = 30;
/** `idle` keeps this many seconds away from the keys that are there. */
const IDLE_ROOM = 0.45;
const FULL_TURN = 360;

const round = (value: number) => Math.round(value * 1000) / 1000 + 0;

/** The keyframes of a motion, in seconds relative to the clip. Throws for a motion or option it does not know. */
export function motionKeyframes(op: Omit<AgentMotion, "voice"> & { words?: SpokenWord[] }, clip?: MotionClip): AgentKeyframe[] {
	if (!MOTIONS.includes(op.motion)) throw new Error(`motion must be one of ${MOTIONS.join(", ")}`);
	if (op.words && op.motion !== "talk") throw new Error("only talk follows a voice");
	const words = op.words ? [...op.words].filter((word) => word.end > word.start && word.end > 0).sort((a, b) => a.start - b.start) : undefined;
	if (op.words && !words?.length) throw new Error("the voice has no words in this window");
	const start = op.start ?? (words ? Math.max(0, words[0].start - 0.1) : 0);
	const room = clip ? clip.duration - start : Number.POSITIVE_INFINITY;
	if (room <= 0) throw new Error(`motion start ${start} is after the clip's end (${round(clip!.duration)} s)`);
	const wanted = op.duration ?? (words ? words.at(-1)!.end + 0.2 - start : op.motion === "idle" && clip ? room : DEFAULT_DURATION[op.motion]);
	// A key after the clip's end would land on it.
	const duration = Math.min(wanted, room);
	const intensity = op.intensity ?? 1;
	const speed = op.speed ?? 1;
	if (!(start >= 0) || !Number.isFinite(start)) throw new Error("motion start must be 0 or more seconds");
	const longest = words || op.motion === "idle" ? 600 : 60;
	if (!(duration > 0 && duration <= longest)) throw new Error(`motion duration must be more than 0 and at most ${longest} seconds`);
	if (!(intensity >= 0 && intensity <= 3)) throw new Error("motion intensity must be 0 to 3");
	if (!(speed >= 0.25 && speed <= 4)) throw new Error("motion speed must be 0.25 to 4");
	if (op.to !== undefined) {
		if (op.motion !== "walk") throw new Error("only walk goes to a place");
		const places = Object.entries(op.to ?? {});
		if (!places.length || places.some(([axis, value]) => (axis !== "x" && axis !== "z") || typeof value !== "number" || !Number.isFinite(value))) throw new Error("walk to takes x, z or both, in pixels: to:{x, z}");
	}
	for (const [limb, name] of Object.entries(op.parts ?? {})) {
		if (!LIMBS.includes(limb as Limb)) throw new Error(`motion parts: unknown limb ${limb} (use ${LIMBS.join(", ")})`);
		if (typeof name !== "string" || !name || /[.\s:/[\]]/.test(name)) throw new Error(`motion parts: ${limb} must be a node name`);
	}
	const part = { ...DEFAULT_PARTS, ...op.parts };
	const end = start + duration;
	const keys: AgentKeyframe[] = [];
	const pathOf = (limb: Limb, channel: string) => `part.${part[limb]}.${channel}`;
	/** Whether the clip already holds this arm up; `during`: also only somewhere inside the motion. */
	const isPosed = (arm: Limb, during = false) => !!clip && ["rotationX", "rotationZ"].some((channel) => {
		const path = pathOf(arm, channel);
		const times = [start, end, ...(during ? clip.keyTimes(path).filter((time) => time > start && time < end) : [])];
		return times.some((time) => Math.abs(clip.valueAt(path, time)) > POSED * (during ? Math.max(1, intensity) : 1));
	});
	const key = (limb: Limb, channel: string, time: number, value: number, easing: AgentEasing = "ease-in-out") => {
		keys.push({ path: pathOf(limb, channel), time: round(Math.min(end, Math.max(start, time))), value: round(value), easing });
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
			const arms = ([["armR", -0.8], ["armL", 0.8]] as const).filter(([arm]) => !isPosed(arm));
			beats(0.15).forEach((t, i) => {
				const phase = pattern[i % 4];
				key("legR", "rotationX", t, swing * phase);
				key("legL", "rotationX", t, -swing * phase);
				for (const [arm, share] of arms) key(arm, "rotationX", t, share * swing * phase);
				key("character", "positionY", t, phase === 0 ? 0.04 * intensity : 0);
			});
			for (const limb of ["legR", "legL", ...arms.map(([arm]) => arm)] as const) key(limb, "rotationX", end, 0);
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
				if (isPosed(arm)) continue;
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
		case "shake": {
			// "No": the head turns from side to side, less and less.
			const turns = beats(0.15).slice(1);
			key("head", "rotationY", start, 0);
			turns.forEach((t, i) => key("head", "rotationY", t, 20 * intensity * (i % 2 ? -1 : 1) * (1 - 0.5 * (i / turns.length))));
			key("head", "rotationY", end, 0);
			break;
		}
		case "idle": {
			// Breathing: the arms open a little and close, and the head tilts with them.
			const breath = 0.8 + 0.2 * (clip?.seed ?? 0);
			beats(breath).forEach((t, i) => {
				const open = i % 2;
				key("armR", "rotationZ", t, -5 * open * intensity);
				key("armL", "rotationZ", t, 5 * open * intensity);
				key("head", "rotationZ", t, (i % 4 === 1 ? 2 : i % 4 === 3 ? -2 : 0) * intensity);
				key("head", "rotationX", t, 1.5 * open * intensity);
			});
			for (const [limb, channel] of [["armR", "rotationZ"], ["armL", "rotationZ"], ["head", "rotationZ"], ["head", "rotationX"]] as const) key(limb, channel, end, 0);
			break;
		}
		case "point": {
			// The arm comes up straight ahead, pushes forward once and goes back down.
			const arm: Limb = op.side === "left" ? "armL" : "armR";
			const up = -88 * Math.min(1, intensity);
			const rise = Math.min(0.25, duration / 4);
			key(arm, "rotationX", start, 0);
			key(arm, "rotationX", start + rise, up, "out-back");
			key(arm, "rotationX", start + rise * 1.6, up + 10 * intensity);
			key(arm, "rotationX", start + rise * 2.2, up);
			key(arm, "rotationX", end - rise, up);
			key(arm, "rotationX", end, 0);
			break;
		}
		case "shrug": {
			// Both arms open to the sides and a little forward, and the head tilts.
			const rise = Math.min(0.25, duration / 4);
			const hold = (limb: Limb, channel: string, value: number) => {
				key(limb, channel, start, 0);
				key(limb, channel, start + rise, value, "out-back");
				key(limb, channel, end - rise, value);
				key(limb, channel, end, 0);
			};
			for (const [arm, sign] of [["armR", -1], ["armL", 1]] as const) {
				hold(arm, "rotationX", -45 * intensity);
				hold(arm, "rotationZ", 50 * sign * intensity);
			}
			hold("head", "rotationZ", 10 * intensity);
			break;
		}
		case "cheer": {
			// Both arms up, pumping, with a small hop at every beat.
			const rise = Math.min(0.25, duration / 4);
			const up = 160 * Math.min(1, intensity);
			const hops = beats(0.2).filter((t) => t > start + rise && t < end - rise);
			for (const [arm, sign] of [["armR", -1], ["armL", 1]] as const) {
				key(arm, "rotationZ", start, 0);
				key(arm, "rotationZ", start + rise, up * sign, "out-back");
				hops.forEach((t, i) => key(arm, "rotationZ", t, (i % 2 ? up : up - 25 * intensity) * sign));
				key(arm, "rotationZ", end - rise, up * sign);
				key(arm, "rotationZ", end, 0);
			}
			key("character", "positionY", start, 0);
			key("character", "positionY", start + rise, 0, "ease-out");
			hops.forEach((t, i) => key("character", "positionY", t, i % 2 ? 0 : 0.12 * intensity, i % 2 ? "ease-out" : "ease-in"));
			key("character", "positionY", end - rise, 0);
			key("character", "positionY", end, 0);
			break;
		}
		case "talk": {
			const hand = !isPosed("armR", true);
			const gesture = (time: number, value: number, easing?: AgentEasing) => { if (hand) key("armR", "rotationX", time, value, easing); };
			if (words) {
				// On the voice: a nod on each word (bigger for long words), still in the pauses, a glance aside
				// now and then, and a hand that opens each phrase.
				const inWindow = words.filter((word) => word.start >= start - 1e-6 && word.start < end);
				key("head", "rotationX", start, 0);
				key("head", "rotationY", start, 0);
				gesture(start, 0);
				inWindow.forEach((word, i) => {
					const previous = inWindow[i - 1];
					const next = inWindow[i + 1];
					const phrase = !previous || word.start - previous.end > 0.45;
					if (previous && phrase) {
						key("head", "rotationX", previous.end + 0.12, 0);
						gesture(previous.end + 0.15, 0);
					}
					const long = word.end - word.start > 0.35;
					key("head", "rotationX", word.start, (i % 2 ? 4 : 7) * intensity * (long ? 1.3 : 1), "ease-out");
					key("head", "rotationX", Math.min(word.end, next?.start ?? word.end), 1.5 * intensity);
					if (i % 4 === 3) key("head", "rotationY", word.start, (i % 8 === 3 ? 5 : -5) * intensity);
					if (phrase) gesture(word.start + 0.05, -25 * intensity, "out-back");
				});
				const last = inWindow.at(-1);
				if (last) {
					key("head", "rotationX", Math.min(end, last.end + 0.12), 0);
					gesture(Math.min(end, last.end + 0.15), 0);
				}
				key("head", "rotationX", end, 0);
				key("head", "rotationY", end, 0);
				gesture(end, 0);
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
			gesture(start, 0);
			gesture(start + duration * 0.3, -25 * intensity);
			gesture(start + duration * 0.7, -10 * intensity);
			gesture(end, 0);
			break;
		}
	}
	if (!clip) return op.to ? [...keys, ...walkTo(op, start, end, 0, 0, 0)] : keys;
	if (op.motion === "idle") {
		// Only where nothing moves the part already, on top of the pose it has there.
		return keys
			.filter(({ path, time }) => !clip.keyTimes(path).some((taken) => Math.abs(taken - time) < IDLE_ROOM))
			.map((each) => ({ ...each, value: round(Number(each.value) + clip.valueAt(each.path, each.time)) }));
	}
	const placed = keys.map((each) => {
		const from = clip.valueAt(each.path, start), to = clip.valueAt(each.path, end);
		return { ...each, value: round(Number(each.value) + from + ((to - from) * (each.time - start)) / duration) };
	});
	if (!op.to) return placed;
	return [...placed, ...walkTo(op, start, end, clip.valueAt("transform.positionX", start), clip.valueAt("transform.positionZ", start), clip.valueAt("rotationY", start))];
}

/** The way of a walk `to` a place, and the turn towards it at the start. */
function walkTo({ to = {}, face = true }: Pick<AgentMotion, "to" | "face">, start: number, end: number, x: number, z: number, turned: number): AgentKeyframe[] {
	const keys: AgentKeyframe[] = [];
	const move = (path: string, from: number, value: number) => keys.push({ path, time: round(start), value: round(from), easing: "linear" }, { path, time: round(end), value: round(value) });
	if (to.x !== undefined) move("transform.positionX", x, to.x);
	if (to.z !== undefined) move("transform.positionZ", z, to.z);
	const dx = (to.x ?? x) - x, dz = (to.z ?? z) - z;
	if (!face || Math.hypot(dx, dz) < 1) return keys;
	// 0 faces the camera (towards more Z), and more turns to the right of the picture. The short way round.
	const heading = (Math.atan2(dx, dz) * 180) / Math.PI;
	const turn = ((((heading - turned) % FULL_TURN) + FULL_TURN * 1.5) % FULL_TURN) - FULL_TURN / 2;
	if (Math.abs(turn) < 1) return keys;
	keys.push({ path: "rotationY", time: round(start), value: round(turned), easing: "ease-in-out" }, { path: "rotationY", time: round(Math.min(end, start + 0.25)), value: round(turned + turn) });
	// A turn that was to come later in the walk would turn it away again.
	if (end > start + 0.25) keys.push({ path: "rotationY", time: round(end), value: round(turned + turn) });
	return keys;
}

const MOTION_FIELDS: Record<keyof AgentMotion, true> = { motion: true, start: true, duration: true, intensity: true, speed: true, side: true, to: true, face: true, parts: true, voice: true };
/** Motions an added element brings, which wait until every clip and its keyframes are in. */
export type PendingMotions = { sceneId: string; elementId: string; motions: AgentMotion[]; label: string };

export function pushMotions(pending: PendingMotions[], e: Pick<AgentElement, "agent_id" | "name" | "motions">, { id }: { id: string }, sceneId = ""): void {
	if (e.motions === undefined) return;
	const label = e.agent_id ?? e.name;
	if (!Array.isArray(e.motions)) throw new Error(`motions must be a list of {motion, start?, …} (${label})`);
	for (const motion of e.motions as unknown[]) {
		if (!motion || typeof motion !== "object") throw new Error(`motions must be a list of {motion, start?, …} (${label})`);
		const unknown = Object.keys(motion).filter((field) => !Object.hasOwn(MOTION_FIELDS, field));
		if (unknown.length) throw new Error(`motions: unknown field${unknown.length > 1 ? "s" : ""} ${unknown.join(", ")}; a motion takes ${Object.keys(MOTION_FIELDS).join(", ")} (${label})`);
	}
	pending.push({ sceneId, elementId: id, motions: e.motions, label });
}
