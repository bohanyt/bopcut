import { expect, test } from "bun:test";
import { createTilePace } from "./tile-pace";

/** Plays at 30 pictures a second for `seconds`, with `late` of each second's pictures left out, and counts how often the angles are drawn in each second. */
function player(pace: ReturnType<typeof createTilePace>) {
	let now = 0;
	return (seconds: number, late: number | ((rate: number) => number) = 0) => Array.from({ length: seconds }, () => {
		let drawn = 0;
		const missing = typeof late === "number" ? late : late(pace.rate());
		for (let frame = 0; frame < 30; frame++) {
			now += 1000 / 30;
			if (frame % 2 === 1 && frame < missing * 2) continue;
			if (pace.shown(now, 1000 / 30)) drawn++;
		}
		return drawn;
	});
}

test("fifteen a second while the picture keeps up, also over a cut that makes one late", () => {
	const play = player(createTilePace());
	expect(play(4)).toEqual([15, 15, 15, 15]);
	for (const drawn of play(5, 1)) expect(drawn).toBeGreaterThanOrEqual(14);
});

test("a picture that comes late too often makes them give way, down to two a second and never to none", () => {
	const play = player(createTilePace());
	play(1);
	const drawn = play(6, 5);
	expect(drawn.slice(-3)).toEqual([2, 2, 2]);
	expect(drawn).toEqual(drawn.toSorted((a, b) => b - a));
});

test("after a calm while they are drawn more often again; what made the picture late is tried less and less often", () => {
	const pace = createTilePace();
	const play = player(pace);
	play(6, 5);
	expect(pace.rate()).toBe(2);
	play(16);
	expect(pace.rate()).toBe(15);
	// A computer that keeps up with eight and not with fifteen.
	const rates = Array.from({ length: 120 }, () => { play(1, (rate) => (rate === 15 ? 5 : 0)); return pace.rate(); });
	expect(new Set(rates.slice(2))).toEqual(new Set([8, 15]));
	expect(rates.slice(0, 40).filter((rate) => rate === 15).length).toBeGreaterThan(rates.slice(80).filter((rate) => rate === 15).length);
	// Once nothing else is in the way: the first step waits that long, the next ones do not.
	play(6, 5);
	expect(pace.rate()).toBe(2);
	play(64 + 4 + 4 + 2);
	expect(pace.rate()).toBe(15);
});

test("starting after a rest is not late, and a phone stays at two a second", () => {
	const pace = createTilePace();
	for (let now = 0; now < 60_000; now += 5000) expect(pace.shown(now, 33)).toBe(true);
	expect(pace.rate()).toBe(15);
	const phone = player(createTilePace({ few: true }));
	expect(phone(8)).toEqual(Array(8).fill(2));
});
