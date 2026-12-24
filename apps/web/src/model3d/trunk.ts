import type { Vec3 } from "@/agent/acting/rig";

/** How far the body comes out at a height: to both sides, to the front and to the back. */
export type Belt = { wide: number; front: number; back: number };
/** The body between the hips and the shoulders, as the chest has it, belt by belt from `from` up, and how thick the arms are at the elbow (from its middle). */
export type Trunk = { from: number; step: number; belts: Belt[]; arm: number };

const BELTS = 10;

/** The body and the thickness of an arm from their skin: `body` as the chest has it, `arm` as a forearm that hangs straight down from its elbow. */
export function trunkOf(body: readonly Vec3[], arm: readonly Vec3[], shoulder: Vec3): Trunk | undefined {
	// What goes with the body beyond the shoulder is the sleeve.
	const skin = body.filter(([x, y]) => y < shoulder[1] && Math.abs(x) < Math.abs(shoulder[0]) * 1.15);
	if (skin.length < 24) return undefined;
	const from = skin.reduce((least, [, y]) => Math.min(least, y), shoulder[1]), step = (shoulder[1] - from) / BELTS;
	if (step < 1e-3) return undefined;
	const belts = Array.from({ length: BELTS }, (_, i): Belt | undefined => {
		// A few points stand for all of it, so each belt looks at the ones beside it too.
		const row = skin.filter(([, y]) => Math.abs((y - from) / step - 0.5 - i) < 1);
		return row.length < 3 ? undefined : row.reduce<Belt>(({ wide, front, back }, [x, , z]) => ({ wide: Math.max(wide, Math.abs(x)), front: Math.max(front, z), back: Math.min(back, z) }), { wide: 0, front: Number.NEGATIVE_INFINITY, back: Number.POSITIVE_INFINITY });
	});
	if (!belts.some(Boolean)) return undefined;
	const near = (at: number) => belts.reduce<{ belt?: Belt; far: number }>((best, belt, i) => (belt && Math.abs(i - at) < best.far ? { belt, far: Math.abs(i - at) } : best), { far: Number.POSITIVE_INFINITY }).belt!;
	const around = arm.map(([x, , z]) => Math.hypot(x, z)).sort((a, b) => a - b);
	return { from, step, belts: belts.map((belt, i) => belt ?? near(i)), arm: around[Math.floor(around.length * 0.7)] ?? 0.05 };
}

/** How deep a place is in the body, as the chest has it, with `more` around it; 0 or less: outside. */
export function depthIn({ from, step, belts }: Trunk, [x, y, z]: Vec3, more = 0): number {
	const at = Math.max(0, Math.min(belts.length - 1, (y - from) / step - 0.5)), low = Math.floor(at), high = Math.min(belts.length - 1, low + 1), of = (key: keyof Belt) => belts[low][key] + (belts[high][key] - belts[low][key]) * (at - low);
	const wide = of("wide") + more, deep = (of("front") - of("back")) / 2 + more, off = Math.hypot(x / wide, (z - (of("front") + of("back")) / 2) / deep);
	return Math.min((1 - off) * Math.min(wide, deep), y - from + more);
}

/** The same of somebody else's size. */
export const grownTrunk = ({ from, step, belts, arm }: Trunk, share: number): Trunk => ({ from: from * share, step: step * share, arm: arm * share, belts: belts.map(({ wide, front, back }) => ({ wide: wide * share, front: front * share, back: back * share })) });
