// What a face says: brows and a mouth for each feeling, eyes that go ahead of the head and dart about, and blinks. Each
// is written for every kind of face there is (a blocky one, one made elsewhere); the parts a character has not are left out.
import { FACE_FORWARD } from "@/model3d/blocky-character";
import type { OwnCharacter } from "@/model3d/own-character";
import { nearest } from "../guide/ops";
import { blinks, randomOf } from "./alive";
import type { Body } from "./body";

/** `tilt`: degrees the brows go down towards the nose; `raise`: how far up, 1 as in surprise; `mouths`: what a mouth like that is called. */
type Feeling = { tilt: number; raise: number; /** Only the right brow goes up. */ one?: true; mouths: readonly string[]; /** Without such a mouth, the one that talks stays open for a moment. */ gapes?: true; /** Without such a mouth, a smile that is always there is turned over. */ droops?: true };
export const FEELINGS = {
	neutral: { tilt: 0, raise: 0, mouths: [] },
	happy: { tilt: -4, raise: 0.35, mouths: ["Happy", "Grin", "Laugh", "Joy", "Smile", "Nyengir", "Senyum", "Senang", "Tertawa"] },
	sad: { tilt: -16, raise: 0.25, mouths: ["Sad", "Frown", "Cry", "Sedih", "Cemberut"], droops: true },
	angry: { tilt: 18, raise: -0.4, mouths: ["Angry", "Mad", "Teeth", "Marah", "Sad", "Frown", "Cemberut"], droops: true },
	surprised: { tilt: -3, raise: 1, mouths: ["Surprised", "Shocked", "O", "Oh", "Wow", "Kaget", "Terkejut"], gapes: true },
	worried: { tilt: -13, raise: 0.55, mouths: ["Worried", "Nervous", "Afraid", "Fear", "Cemas", "Takut", "Sad", "Frown", "Sedih"], droops: true },
	smug: { tilt: 6, raise: 0.8, one: true, mouths: ["Smug", "Smirk", "Sinis", "Grin", "Nyengir", "Happy"] },
} as const satisfies Record<string, Feeling>;
export type FeelingName = keyof typeof FEELINGS;
export const FEELING_NAMES = Object.keys(FEELINGS) as FeelingName[];
const isFeeling = (name: string): name is FeelingName => Object.hasOwn(FEELINGS, name);
/** Its own mouths, beside the one that talks, as a blocky character has them (blocky-character.ts). */
export const BLOCKY_MOUTHS = ["Happy", "Sad", "O"] as const;
/** What gestures look like in the face while they last. */
export const FELT: Partial<Record<string, FeelingName>> = { angry: "angry", shout: "angry", shocked: "surprised", "head-down": "sad", laugh: "happy", cheer: "happy", jump: "happy" };

/** A feeling, or a mouth the character has. */
export function readFace(value: unknown, mouths: readonly string[], label: string): { face: string } | { problem: string } {
	const list = [...FEELING_NAMES, ...mouths], name = typeof value === "string" ? list.find((each) => each === value) ?? list.find((each) => each.toLowerCase() === value.toLowerCase().replace(/^mouth_/, "")) : undefined;
	if (name) return { face: name };
	const near = nearest(String(value), list);
	return { problem: `${label}: no ${JSON.stringify(value)}${near ? ` (did you mean ${near}?)` : ""}. Pick one of ${list.join(", ")}` };
}

export type Felt = { from: number; to: number; face: string };

/** The feeling at every moment it changes: the ones that stay in the order they were asked for, and those of a gesture over them. */
export function changesOf(stay: readonly { from: number; face: string }[], passing: readonly Felt[], length: number): Felt[] {
	const at = (time: number) => [...passing].reverse().find(({ from, to }) => from <= time + 1e-6 && to > time + 1e-6)?.face ?? [...stay].reverse().find(({ from }) => from <= time + 1e-6)?.face ?? "neutral";
	const times = [...new Set([0, ...stay.map(({ from }) => from), ...passing.flatMap(({ from, to }) => [from, to])])].filter((time) => time >= 0 && time < length).sort((a, b) => a - b);
	return times.map((from, i) => ({ from, to: times[i + 1] ?? length, face: at(from) })).reduce<Felt[]>((out, each) => { const last = out.at(-1); if (last?.face === each.face) last.to = each.to; else out.push(each); return out; }, []);
}

/** Puts the feelings on the face. `mouths`: the ones the character has; `rest`: the one that is there when no other is; `talks`: when the mouth that talks is open; `head`: how large the head is. */
export function wear(body: Body, felt: readonly Felt[], { mouths, rest, talks, head }: { mouths: readonly string[]; rest?: string; talks: readonly { from: number; to: number }[]; head: number }): void {
	const used = new Set<string>(), shows: Felt[] = [], open = talks.map(({ from, to }) => ({ from, to }));
	for (const { from, to, face } of felt) {
		const { tilt, raise, one, mouths: named, gapes, droops }: Feeling = isFeeling(face) ? FEELINGS[face] : FEELINGS.neutral;
		const mouth = isFeeling(face) ? named.flatMap((name) => mouths.find((each) => each.toLowerCase() === name.toLowerCase()) ?? [])[0] : face;
		if (mouth) { used.add(mouth); shows.push({ from, to, face: mouth }); }
		else if (gapes && !talks.some((talk) => talk.from < from + 0.9 && talk.to > from)) { const until = Math.min(to, from + 0.9); body.set("part.Mouth.positionZ", from, FACE_FORWARD); body.set("part.Mouth.positionZ", until, 0); open.push({ from, to: until }); }
		if (rest && !mouth) body.set(`part.${rest}.rotationZ`, from, droops && /smile|senyum/i.test(rest) ? 180 : 0);
		for (const [side, sign] of [["R", -1], ["L", 1]] as const) {
			const turn = one && side === "L" ? 0 : tilt * sign, up = one && side === "L" ? -0.15 : raise;
			body.ease(`part.Eyebrow${side}.rotationZ`, from, turn);
			body.ease(`part.Eyebrow${side}.positionY`, from, up * 0.014 * head);
			// The brows of a blocky face are only there when they say something.
			const shown = Math.abs(turn) > 5 || up > 0.9;
			body.set(`part.Brow${side}.positionZ`, from, shown ? FACE_FORWARD : 0);
			if (shown) { body.set(`part.Brow${side}.rotationZ`, from, turn); body.set(`part.Brow${side}.positionY`, from, Math.max(0, up) * 0.045); }
		}
	}
	for (const side of ["R", "L"]) body.set(`part.Brow${side}.positionZ`, -1, 0);
	// Only one mouth at a time.
	if (rest) {
		body.set(`part.${rest}.visible`, -1, true);
		const others = [...open, ...shows].sort((a, b) => a.from - b.from).reduce<{ from: number; to: number }[]>((out, { from, to }) => { const last = out.at(-1); if (last && from <= last.to + 1e-6) last.to = Math.max(last.to, to); else out.push({ from, to }); return out; }, []);
		for (const { from, to } of others) { body.set(`part.${rest}.visible`, from, false); if (to < body.length) body.set(`part.${rest}.visible`, to, true); }
	}
	// While it talks, the mouth that opens takes the place of the one that feels.
	for (const mouth of used) {
		const path = `part.Mouth_${mouth}.positionZ`;
		body.set(path, -1, 0);
		for (const { from, to } of shows.filter(({ face }) => face === mouth)) {
			body.set(path, from, FACE_FORWARD);
			for (const talk of talks) if (talk.from < to && talk.to > from) { body.set(path, Math.max(from, talk.from), 0); if (talk.to < to) body.set(path, talk.to, FACE_FORWARD); }
			if (to < body.length) body.set(path, to, 0);
		}
	}
}

/** Blinks, and eyes that go ahead of the head and are never quite still. After the head has its turns. */
export function eyes(body: Body, seed: number, pupils: OwnCharacter["pupils"] = {}): void {
	for (const part of ["Eyelids", "LidR", "LidL"]) {
		body.set(`part.${part}.positionZ`, 0, 0);
		for (const time of blinks(body.length, seed, body.quick)) { body.set(`part.${part}.positionZ`, time, FACE_FORWARD); body.set(`part.${part}.positionZ`, time + 0.1, 0); }
	}
	if (!body.alive) return;
	const random = randomOf(seed + 0.75), put = (time: number, x: number, y: number) => { for (const side of ["R", "L"] as const) { body.set(`part.Pupil${side}.positionX`, time, Math.round(x * 1e5) / 1e5); body.set(`part.Pupil${side}.positionY`, time, Math.round(y * 1e5) / 1e5); const follows = pupils[side]; if (follows) body.set(`part.Pupil${side}.positionZ`, time, Math.round(follows(x, y) * 1e5) / 1e5); } };
	const ahead = body.glances.map(({ time, by }) => ({ from: Math.max(0, time - 0.07), to: time + 0.16, x: Math.max(-0.011, Math.min(0.011, by * 0.0003)) }));
	for (let time = 0; time < body.length; time += 0.35 + 0.9 * random()) {
		const x = (random() - 0.5) * 0.0058 * body.alive, y = (random() - 0.5) * 0.0032 * body.alive;
		if (!ahead.some(({ from, to }) => time > from - 0.05 && time < to + 0.05)) put(time, x, y);
	}
	for (const { from, to, x } of ahead) { put(from, x, 0); put(to, 0, 0); }
}
