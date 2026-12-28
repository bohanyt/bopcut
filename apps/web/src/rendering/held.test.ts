import { expect, test } from "bun:test";
import { applyHeld, HELD_MOVES, heldAt, heldCurve, heldFrom, heldSeconds, type HeldSettings, heldShort, heldText, lensOf, readHeld } from "./held";

const plain = { position: { x: 100, y: -40 }, scaleX: 1.2, scaleY: 1.2, rotate: 5 };
const canvas = { width: 1920, height: 1080 };
const settings = (move: HeldSettings["move"], more: Partial<HeldSettings> = {}): HeldSettings => ({ move, strength: 1, smooth: 0, start: 0, on: "clip", ...more });
/** A made-up measured movement: 2 seconds, 20 moments a second, a wave that comes round. */
const wave = heldFrom(20, Array.from({ length: 40 }, (_, i) => ({ turn: 1.5 * Math.sin((2 * Math.PI * i) / 40), up: 0.8 * Math.cos((2 * Math.PI * i) / 20), roll: 0.5 * Math.sin((2 * Math.PI * i) / 10), near: 0.01 * Math.sin((2 * Math.PI * i) / 40) })));
const parts = ["turn", "up", "roll", "near"] as const;

test("a clip without the settings is as it was, and so is one at strength 0", () => {
	expect(readHeld({})).toBeUndefined();
	expect(readHeld({ "held.like": "none", "held.strength": 1 })).toBeUndefined();
	expect(readHeld({ "held.like": "walk", "held.strength": 0 })).toBeUndefined();
	// A movement from a video without its curve, or with one that is none, is no movement.
	expect(readHeld({ "held.like": "video" })).toBeUndefined();
	expect(readHeld({ "held.like": "video", "held.curve": "h1:20:!!" })).toBeUndefined();
	expect(readHeld({ "held.like": "dance" })).toBeUndefined();
	expect(applyHeld({ transform: plain, settings: undefined, seconds: 1, canvas })).toBe(plain);
	expect(applyHeld({ transform: plain, settings: settings("run", { strength: 0 }), seconds: 1, canvas })).toBe(plain);
	// A camera of a 3D scene turns where it stands instead (space3d/camera.ts): its clip is not moved in the picture.
	expect(applyHeld({ transform: plain, settings: settings("run", { on: "camera" }), seconds: 1, canvas })).toBe(plain);
	expect(readHeld({ "held.like": "walk", "held.strength": 5, "held.smooth": -1, "held.start": 2 }, "camera")).toEqual({ move: "walk", strength: 2, smooth: 0, start: 2, on: "camera" });
});

test("a measured movement is kept as a short text and read back as it was", () => {
	const text = heldText(wave);
	expect(text.startsWith("h1:20:")).toBe(true);
	// 40 moments of four numbers, 16 bits each, in base64.
	expect(text.length).toBe(6 + Math.ceil((40 * 4 * 2) / 3) * 4);
	const back = heldCurve(text)!;
	expect([back.rate, [...back.values]]).toEqual([20, [...wave.values]]);
	expect(heldSeconds(back)).toBe(2);
	expect(readHeld({ "held.like": "video", "held.curve": text })!.move).toBe(back);
	for (const none of ["", "h1:20:", "h2:20:AAAA", "h1:0:AAAAAAAAAAAAAAAAAAAAAA==", "h1:20:AAAAAAA", `h1:20:${"A".repeat(4 * 3200 + 4)}`]) expect(heldCurve(none)).toBeNull();
});

test("a kept movement says which video it is from, and has a short name of its own", () => {
	const text = heldText({ ...wave, from: { name: "my:  walk.mp4", at: 1.23456 } });
	expect(text).toBe(`${heldText(wave)}:1.235:my: walk.mp4`);
	expect(heldCurve(text)).toEqual({ ...wave, from: { name: "my: walk.mp4", at: 1.235 } });
	expect(heldCurve(heldText(wave))).not.toHaveProperty("from");
	expect(heldCurve(heldText({ ...wave, from: { name: "w".repeat(200), at: 0 } }))!.from!.name).toHaveLength(60);
	expect(heldShort(text)).toMatch(/^my: walk\.mp4 from 1\.235 s #[0-9a-z]{7}$/);
	expect(heldShort(heldText(wave))).toMatch(/^a video #[0-9a-z]{7}$/);
	// Another curve from the same place has another name, and what is none keeps its own.
	const other = heldText({ rate: 20, values: wave.values.map((value) => -value), from: { name: "my: walk.mp4", at: 1.235 } });
	expect(heldShort(other)).not.toBe(heldShort(text));
	expect(heldShort("walk")).toBe("walk");
});

test("a frame reads the movement at its own time alone, and a loop has no jump", () => {
	const held = settings(wave), frames = Array.from({ length: 90 }, (_, i) => i / 30);
	const inOrder = frames.map((time) => heldAt(held, time)), backwards = [...frames].reverse().map((time) => heldAt(held, time)).reverse();
	expect(backwards).toEqual(inOrder);
	// At a kept moment it is the kept number; between two it lies between them.
	expect(heldAt(held, 0.5).turn).toBeCloseTo(1.5, 2);
	expect(heldAt(held, 0.525).turn).toBeGreaterThan(1.48);
	// After its 2 seconds it starts again where it began: the same a loop later, and no step at the seam larger than anywhere else.
	for (const time of [0, 0.31, 1.99]) for (const part of parts) expect(heldAt(held, time + 2)[part]).toBeCloseTo(heldAt(held, time)[part], 9);
	const step = (time: number) => Math.abs(heldAt(held, time + 1 / 60).turn - heldAt(held, time).turn);
	const largest = Math.max(...Array.from({ length: 118 }, (_, i) => step(i / 60)));
	expect(Math.max(step(1.98), step(1.99), step(2))).toBeLessThanOrEqual(largest);
	// Where in the movement the clip begins.
	expect(heldAt(settings(wave, { start: 0.7 }), 0.4)).toEqual(heldAt(held, 1.1));
	expect(heldAt(settings(wave, { start: -0.5 }), 0.25)).toEqual(heldAt(held, 1.75));
});

test("strength is how much of it, and smoothing takes the trembling out and leaves the swaying", () => {
	for (const move of [...HELD_MOVES, wave]) {
		const [once, twice] = [heldAt(settings(move), 1.3), heldAt(settings(move, { strength: 2 }), 1.3)];
		for (const part of parts) expect(twice[part]).toBeCloseTo(2 * once[part], 9);
	}
	// How much it changes from one frame to the next (the trembling), and how far it goes at all (the swaying).
	const tremble = (held: HeldSettings) => Array.from({ length: 300 }, (_, i) => Math.abs(heldAt(held, (i + 1) / 60).up - 2 * heldAt(held, i / 60).up + heldAt(held, (i - 1) / 60).up)).reduce((a, b) => a + b);
	const sway = (held: HeldSettings) => Math.max(...Array.from({ length: 600 }, (_, i) => Math.abs(heldAt(held, i / 20).turn)));
	expect(tremble(settings("run", { smooth: 1 }))).toBeLessThan(0.2 * tremble(settings("run")));
	expect(tremble(settings("run", { smooth: 0.5 }))).toBeLessThan(0.7 * tremble(settings("run")));
	expect(sway(settings("calm", { smooth: 1 }))).toBeGreaterThan(0.8 * sway(settings("calm")));
});

test("the movements made by code are those of hands: small when calm, with the steps when walking, a bump that dies away", () => {
	const far = (move: HeldSettings["move"], part: (typeof parts)[number], from = 0, to = 20) => Math.max(...Array.from({ length: Math.round((to - from) * 60) }, (_, i) => Math.abs(heldAt(settings(move), from + i / 60)[part])));
	expect(far("calm", "turn")).toBeLessThan(0.7);
	expect(far("calm", "turn")).toBeGreaterThan(0.3);
	expect(far("walk", "up")).toBeGreaterThan(far("calm", "up"));
	expect(far("run", "up")).toBeGreaterThan(far("walk", "up") * 1.5);
	expect(far("run", "up")).toBeLessThan(3);
	// Walking: the picture goes up and down 1.8 times a second.
	const ups = Array.from({ length: 600 }, (_, i) => heldAt(settings("walk"), i / 60).up), crossings = ups.filter((up, i) => i > 0 && up >= 0 && ups[i - 1] < 0).length;
	expect(crossings).toBeGreaterThanOrEqual(16);
	expect(crossings).toBeLessThanOrEqual(20);
	// A jolt: calm before its second 0, hard right after, and calm again within a second.
	expect(far("jolt", "up", -3, 0)).toBeLessThan(0.4);
	expect(far("jolt", "up", 0, 0.3)).toBeGreaterThan(1.5);
	expect(far("jolt", "up", 1, 4)).toBeLessThan(0.4);
	// No jump as it starts.
	expect(Math.abs(heldAt(settings("jolt"), 0.001).up - heldAt(settings("jolt"), -0.001).up)).toBeLessThan(0.3);
});

test("a clip goes the other way in the picture than the camera turns", () => {
	const lens = lensOf(1920, 1080), still = { turn: 0, up: 0, roll: 0, near: 0 };
	expect(lens).toBeCloseTo(1101.4 / Math.tan((39.5 * Math.PI) / 180), 0);
	const moved = (moment: Partial<typeof still>) => applyHeld({ transform: plain, settings: settings(heldFrom(20, [{ ...still, ...moment }, { ...still, ...moment }])), seconds: 0, canvas });
	// 1 degree to the right: the picture goes left by what a phone's lens makes of a degree, about 23 pixels of 1920.
	expect(moved({ turn: 1 }).position.x).toBeCloseTo(100 - lens * Math.tan(Math.PI / 180), 6);
	expect(plain.position.x - moved({ turn: 1 }).position.x).toBeGreaterThan(22);
	expect(moved({ up: 1 }).position.y).toBeCloseTo(-40 + lens * Math.tan(Math.PI / 180), 6);
	expect(moved({ roll: 2 }).rotate).toBe(3);
	expect(moved({ near: 0.1 }).scaleX).toBeCloseTo(1.2 * Math.exp(0.1), 9);
	expect(moved({ near: 0.1 }).scaleY).toBeCloseTo(1.2 * Math.exp(0.1), 9);
	expect(moved({})).toBe(plain);
});
