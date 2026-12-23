// The camera of an animated scene by name: which shot of whom, and how it moves. Places, distances and angles come from
// where people stand and face; nobody else stands in the way, and the camera stays inside the walls.
import type { AgentElement } from "../elements";
import type { Line } from "./said";

export const SHOTS = ["wide", "two", "close", "face", "over-shoulder"] as const;
export type ShotName = (typeof SHOTS)[number];
export const MOVES = ["still", "in", "out", "orbit-left", "orbit-right", "handheld", "jolt"] as const;
export type MoveName = (typeof MOVES)[number];
/** Times in seconds of the scene. */
export type Shot = { shot: ShotName; on: string[]; from: number; to: number; move: MoveName };
/** Somebody in the scene: where they are at a time, where they look (degrees, 0: the camera's side), and whether they sit. */
export type Person = { name: string; at: (time: number) => { x: number; z: number }; facing: (time: number) => number; low: (time: number) => boolean };

const FOV = 40;
const HALF = Math.tan((FOV * Math.PI) / 360);
/** For each shot: room beside the people (units), the nearest the camera comes on a tall and on a wide picture, how high it looks, how high it stands (degrees) and its blur. */
const FRAMES = {
	wide: { pad: 1.9, near: [5.6, 5.4], y: 1.38, elevation: 7, blur: 0 },
	two: { pad: 1.15, near: [4, 3.4], y: 1.33, elevation: 4, blur: 18 },
	close: { pad: 1, near: [3.3, 2.5], y: 1.33, elevation: 4, blur: 38 },
	face: { pad: 0.75, near: [2.1, 1.75], y: 1.56, elevation: 3, blur: 45 },
	"over-shoulder": { pad: 0, near: [0, 0], y: 1.43, elevation: 8, blur: 25 },
} as const satisfies Record<ShotName, object>;
const SITS = 0.3;
/** The shortest shot, in seconds. */
export const SHORTEST_SHOT = 0.4;

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const degrees = (value: number) => (value * 180) / Math.PI;
const upright = (value: number) => ((((value + 180) % 360) + 360) % 360) - 180;

type View = { x: number; y: number; z: number; distance: number; orbit: number; elevation: number };

/** Where the camera of a shot looks and stands. `blocked`: somebody else is in front of everything it tried. */
export function viewOf({ shot, on, from, to }: Shot, people: readonly Person[], canvas: { width: number; height: number }, walls?: { side: number; back: number }): View & { blocked: boolean } {
	const time = (from + to) / 2, aspect = canvas.width / canvas.height, { pad, near, y, elevation } = FRAMES[shot];
	const seen = on.map((name) => people.find((person) => person.name === name)!), places = seen.map((person) => person.at(time));
	const xs = places.map(({ x }) => x), zs = places.map(({ z }) => z), across = Math.max(...xs) - Math.min(...xs);
	const x = (Math.max(...xs) + Math.min(...xs)) / 2, z = zs.reduce((sum, value) => sum + value, 0) / zs.length;
	const low = seen.filter((person) => person.low(time)).length / seen.length * SITS;
	const inside = (orbit: number, distance: number) => !walls || (Math.abs(x + Math.sin(radians(orbit)) * distance) < walls.side && z + Math.cos(radians(orbit)) * distance > walls.back);
	if (shot === "over-shoulder") {
		const [behind] = places, other = places[1] ?? people.find(({ name }) => name !== on[0])?.at(time) ?? { x: behind.x, z: behind.z + 1.5 };
		// The nearer they stand, the further to the side, or one hides the other.
		const apart = Math.hypot(behind.x - other.x, behind.z - other.z), aside = Math.max(16, degrees(Math.asin(Math.min(0.88, 0.8 / Math.max(0.1, apart)))));
		const straight = degrees(Math.atan2(behind.x - other.x, behind.z - other.z)), orbit = upright(straight + (straight > 0 ? -aside : aside));
		return { x: (behind.x + other.x) / 2, z: (behind.z + other.z) / 2, y: y - low, distance: apart / 2 + 2.4, orbit, elevation, blocked: false };
	}
	const distance = Math.max((across + pad) / (2 * HALF * aspect) + Math.max(0, Math.max(...zs) - z), near[aspect > 1 ? 1 : 0]);
	const plain = { x, z, y: y - low, distance, orbit: shot === "two" ? -6 : 0, elevation, blocked: false };
	if (on.length > 1 || shot === "wide" || shot === "two") return plain;
	// One person: from where they look, less a little, and past everybody else.
	const others = people.filter(({ name }) => !on.includes(name)).map((person) => person.at(time));
	const clear = (orbit: number, away: number) => inside(orbit, away) && !others.some((other) => {
		const dx = Math.sin(radians(orbit)), dz = Math.cos(radians(orbit)), ahead = (other.x - x) * dx + (other.z - z) * dz;
		return ahead > 0.1 && ahead < away + 0.5 && Math.abs((other.x - x) * dz - (other.z - z) * dx) < 0.62;
	});
	const start = Math.max(-95, Math.min(95, upright(seen[0].facing(time)) * 0.72));
	for (const share of [1, 0.8, 0.65]) for (const turn of [0, 18, -18, 32, -32, 46, -46, 60, -60]) {
		if (Math.abs(start + turn) <= 100 && clear(start + turn, distance * share)) return { ...plain, orbit: start + turn, distance: distance * share };
	}
	return { ...plain, orbit: start, blocked: true };
}

/** The camera clips of a scene, one after another. `pixels`: canvas pixels in one unit. */
export function cameraClips(shots: readonly Shot[], people: readonly Person[], { canvas, pixels, id, seed, walls }: { canvas: { width: number; height: number }; pixels: number; id: string; seed: number; walls?: { side: number; back: number } }): AgentElement[] {
	return shots.map((shot, i) => {
		const view = viewOf(shot, people, canvas, walls), length = shot.to - shot.from, last = Math.round((length - 1 / 30) * 1e4) / 1e4;
		const place = { "transform.positionX": Math.round(view.x * pixels), "transform.positionY": Math.round(-view.y * pixels), "transform.positionZ": Math.round(view.z * pixels) };
		const keyframes: NonNullable<AgentElement["keyframes"]> = [];
		const glide = (path: string, from: number, to: number) => keyframes.push({ path, time: 0, value: Math.round(from * 1000) / 1000, easing: "linear" }, { path, time: last, value: Math.round(to * 1000) / 1000 });
		if (shot.move === "in") glide("cameraDistance", view.distance, view.distance * 0.88);
		if (shot.move === "out") glide("cameraDistance", view.distance, view.distance * 1.12);
		if (shot.move === "orbit-left" || shot.move === "orbit-right") glide("cameraOrbit", view.orbit, view.orbit + (shot.move === "orbit-left" ? -14 : 14));
		if (shot.move === "jolt") [0, 1.6, -1.3, 0.9, -0.5, 0].forEach((value, at) => { if (0.02 + at * 0.05 < last) keyframes.push({ path: "cameraRoll", time: Math.round((0.02 + at * 0.05) * 1000) / 1000, value, easing: "ease-in-out" }); });
		if (shot.move === "handheld") {
			const wave = (time: number, speed: number, off: number) => Math.sin(time * speed) + 0.6 * Math.sin(time * speed * 2.3 + off) + 0.35 * Math.sin(time * speed * 4.1 + off * 2);
			for (let time = 0; time < last; time += 1 / 10) {
				const at = Math.round(time * 1000) / 1000, moment = time + seed + shot.from;
				keyframes.push({ path: "cameraRoll", time: at, value: Math.round(80 * wave(moment, 3.1, 1)) / 100, easing: "linear" });
				for (const [path, speed, off, size] of [["transform.positionX", 3.7, 2, 0.02], ["transform.positionY", 4.3, 4, 0.016]] as const) keyframes.push({ path, time: at, value: Math.round(place[path] + size * pixels * wave(moment, speed, off)), easing: "linear" });
			}
		}
		return {
			agent_id: `${id}-camera-${i + 1}`, name: `Camera ${i + 1}: ${shot.shot}`, start: shot.from, duration: length,
			graphic: { definitionId: "camera3d", params: { cameraDistance: Math.round(view.distance * 100) / 100, cameraOrbit: Math.round(view.orbit), cameraElevation: view.elevation, cameraFov: FOV, cameraBlur: FRAMES[shot.shot].blur, cameraGlow: 22, cameraCorners: 70 } },
			params: place, ...(keyframes.length && { keyframes }),
		};
	});
}

/** Shots for a scene nobody planned: everyone first, then whoever speaks, closer when it gets loud, and never long on one picture. */
export function planShots({ length, people, lines, loud, first }: { length: number; people: readonly string[]; lines: readonly Line[]; loud: readonly { who: string; at: number }[]; first: boolean }): Shot[] {
	const cuts: { at: number; shot: ShotName; on: string[]; move: MoveName }[] = [];
	const room = (at: number) => at < length - 0.7 && (!cuts.length || at - cuts[cuts.length - 1].at >= 0.7);
	const speaking = lines.filter(({ who }) => people.includes(who));
	const opening = speaking[0];
	// The voice starts at once: open on the speaker, and show everybody later.
	if (opening && opening.from < 0.5) cuts.push({ at: 0, shot: "close", on: [opening.who], move: "in" });
	else cuts.push({ at: 0, shot: people.length > 1 ? (first ? "wide" : "two") : "close", on: [...people], move: "in" });
	let turn = cuts[0].shot === "close" ? 1 : 0;
	const events = [
		...speaking.flatMap(({ who, from, to, words }) => {
			const inner = words.filter(({ start }, i) => i > 0 && start - from > 1.8 && to - start > 0.8 && start - words[i - 1].end > 0.05).map(({ start }) => start);
			const kept: number[] = [];
			for (const at of inner) if (at - (kept.at(-1) ?? from) > 1.8) kept.push(at);
			return [{ at: from - 0.06, who, loud: false }, ...kept.map((at) => ({ at: at - 0.04, who, loud: false }))];
		}),
		...loud.map(({ who, at }) => ({ at: at - 0.04, who, loud: true })),
	].sort((a, b) => a.at - b.at);
	let loudAt = -9;
	for (const event of events) {
		// A shout keeps its picture for a moment, whoever is shocked by it.
		if (event.at - loudAt < 0.9) continue;
		if (event.loud) loudAt = event.at;
		if (event.at < 0.3 || !room(event.at)) {
			// A loud moment just after a cut takes that cut over.
			const last = cuts[cuts.length - 1];
			if (event.loud && event.at - last.at < 0.7) Object.assign(last, { shot: "face", on: [event.who], move: "jolt" });
			continue;
		}
		const turns: { shot: ShotName; move: MoveName }[] = [{ shot: "close", move: "in" }, { shot: "face", move: "in" }, people.length > 1 ? { shot: "two", move: "orbit-right" } : { shot: "close", move: "orbit-left" }, { shot: "close", move: "handheld" }];
		const pick = event.loud ? { shot: "face", move: "jolt" } as const : turns[turn++ % 4];
		cuts.push({ at: event.at, shot: pick.shot, move: pick.move, on: pick.shot === "two" ? [...people] : [event.who] });
	}
	return cuts.map(({ at, ...cut }, i): Shot => ({ ...cut, from: at, to: cuts[i + 1]?.at ?? length }));
}
