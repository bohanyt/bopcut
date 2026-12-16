import { describe, expect, test } from "bun:test";
import { CAMERA_SETTINGS, type CameraKey, cameraMove } from "./blender-camera";

const FRAMES = 120;
const still = { cameraOrbit: 10, cameraElevation: 5, cameraRoll: 0, cameraTargetX: 1, cameraTargetY: 2, cameraTargetZ: 3, cameraDistance: 8, cameraFov: 40 };
/** The camera at each of the frames, 30 a second: still, but for these. */
const taken = (moving: Partial<Record<keyof typeof still, (frame: number) => number>>, cuts: number[] = [], frames = FRAMES) =>
	({ step: 1 / 30, cuts, values: Object.fromEntries(CAMERA_SETTINGS.map((key) => [key, Array.from({ length: frames }, (_, frame) => moving[key]?.(frame) ?? still[key])])) });
const at = (keys: CameraKey[], time: number) => {
	const next = keys.findIndex((key) => key.time >= time - 1e-9);
	if (next <= 0) return keys[0].value;
	const [from, to] = [keys[next - 1], keys[next]];
	if (to.time - time < 1e-9) return to.value;
	if (from.cut) return from.value;
	const span = to.time - from.time;
	const t = (time - from.time) / span, s = 1 - t;
	const { leaves, arrives } = from.curve ?? { leaves: (to.value - from.value) / span, arrives: (to.value - from.value) / span };
	return from.value * s * s * (1 + 2 * t) + leaves * span * t * s * s + to.value * t * t * (1 + 2 * s) - arrives * span * t * t * s;
};

describe("a camera from Blender", () => {
	test("that goes evenly needs two keyframes, and only for what changes", () => {
		const move = cameraMove(taken({ cameraOrbit: (frame) => 10 + frame * 0.5 }))!;
		expect(Object.keys(move)).toEqual(["cameraOrbit"]);
		expect(move.cameraOrbit).toEqual([{ time: 0, value: 10 }, { time: 119 / 30, value: 69.5 }]);
		expect(cameraMove(taken({}))).toBeNull();
	});

	test("that eases in and out is the same to the eye with a few", () => {
		const ease = (frame: number) => { const part = frame / (FRAMES - 1); return 4 + 6 * part * part * (3 - 2 * part); };
		const { cameraDistance: keys } = cameraMove(taken({ cameraDistance: ease }))!;
		expect(keys).toEqual([{ time: 0, value: 4, curve: { leaves: expect.closeTo(0, 6), arrives: expect.closeTo(0, 6) } }, { time: 119 / 30, value: 10 }]);
		// Three moves in a row, the middle one even, and a shake of the hand on top.
		const path = (frame: number) => (frame < 40 ? Math.sin((frame / 40) * Math.PI) * 3 : frame < 80 ? (frame - 40) / 10 : 4 + ((frame - 80) / 40) ** 3 * 2) + (frame > 100 ? Math.sin(frame * 1.7) * 0.1 : 0);
		const { cameraTargetX } = cameraMove(taken({ cameraTargetX: path }))!;
		expect(cameraTargetX.filter(({ time }) => time <= 100 / 30).length).toBeLessThan(10);
		for (let frame = 0; frame < FRAMES; frame++) expect(Math.abs(at(cameraTargetX, frame / 30) - path(frame))).toBeLessThan(0.0025);
	});

	test("goes on past half a turn", () => {
		const { cameraOrbit } = cameraMove(taken({ cameraOrbit: (frame) => ((170 + frame * 3 + 180) % 360) - 180 }))!;
		expect(cameraOrbit).toEqual([{ time: 0, value: 170 }, { time: 119 / 30, value: 170 + 357 }]);
	});

	test("that hands over to another one jumps, and does not fly there", () => {
		const { cameraTargetX, cameraFov } = cameraMove(taken({ cameraTargetX: (frame) => (frame < 60 ? frame * 0.1 : 50), cameraFov: (frame) => (frame < 60 ? 40 : 20) }, [60]))!;
		expect(cameraTargetX.map(({ value, cut }) => [Math.round(value * 10) / 10, cut])).toEqual([[0, undefined], [5.9, true], [50, undefined], [50, undefined]]);
		expect([at(cameraFov, 59.5 / 30), at(cameraFov, 2)]).toEqual([40, 20]);
	});

	test("that goes over the top of what it looks at turns around at once", () => {
		const { cameraOrbit } = cameraMove(taken({ cameraElevation: (frame) => (frame < 60 ? 60 + frame * 0.5 : 89.5 - (frame - 60) * 0.5), cameraOrbit: (frame) => (frame < 60 ? 0 : 180), cameraRoll: (frame) => (frame < 60 ? 0 : 180) }))!;
		expect(cameraOrbit.map(({ cut }) => cut)).toEqual([undefined, true, undefined, undefined]);
	});

	test("with settings missing, of other lengths or no numbers is left out", () => {
		const good = taken({ cameraOrbit: (frame) => frame });
		for (const bad of [null, {}, { ...good, step: 0 }, { ...good, cuts: null }, { ...good, values: { ...good.values, cameraFov: [40] } }, { ...good, values: { ...good.values, cameraFov: undefined } }, { ...good, values: { ...good.values, cameraFov: Array(FRAMES).fill("40") } }]) {
			expect(cameraMove(bad)).toBeNull();
		}
	});
});
