import { describe, expect, test } from "bun:test";
import { t, video } from "./__tests__/compound-fixtures";
import { heardCompounds } from "./compound-sound";
import type { CompoundElement } from "./types";

const piece = (id: string, start: number, duration: number, trim: number, more: Partial<CompoundElement> = {}): CompoundElement => ({
	id, name: id, type: "compound", sceneId: "talk", startTime: t(start), duration: t(duration), trimStart: t(trim), trimEnd: t(20 - trim - duration), params: {}, ...more,
});
const heard = (...elements: Parameters<typeof heardCompounds>[0][number][]) => heardCompounds(elements).map(({ id, startTime, duration, trimStart, trimEnd }) => [id, ...[startTime, duration, trimStart, trimEnd].map((ticks) => ticks / t(1))]);

describe("the compound clips of a track as the mixers open them", () => {
	test("pieces that go on from each other are one, under the first one's id, whatever their order in the track", () => {
		expect(heard(piece("a", 1, 3, 2), piece("b", 4, 2, 5), piece("c", 6, 1, 7))).toEqual([["a", 1, 6, 2, 12]]);
		expect(heard(piece("b", 4, 2, 5), piece("a", 1, 3, 2))).toEqual([["a", 1, 5, 2, 13]]);
	});

	test("not across a gap, a jump in the scene, another scene, another volume or a volume that changes", () => {
		const a = piece("a", 0, 3, 0);
		const apart = (b: CompoundElement, first = a) => heard(first, b).map(([id]) => id);
		expect(apart(piece("b", 4, 2, 3))).toEqual(["a", "b"]);
		expect(apart(piece("b", 3, 2, 4))).toEqual(["a", "b"]);
		expect(apart(piece("b", 3, 2, 3, { sceneId: "other" }))).toEqual(["a", "b"]);
		expect(apart(piece("b", 3, 2, 3, { params: { volume: -6 } }))).toEqual(["a", "b"]);
		const keys = { volume: { keys: [{ id: "k", time: t(0), value: -6, segmentToNext: "linear", tangentMode: "auto" }] } } as CompoundElement["animations"];
		expect(apart(piece("b", 3, 2, 3, { animations: keys }))).toEqual(["a", "b"]);
		expect(apart(piece("b", 3, 2, 3, { params: { volume: 0 } }))).toEqual(["a"]);
		expect(apart(piece("b", 3, 2, 3, { params: { volume: -6 } }), piece("a", 0, 3, 0, { params: { volume: -6 } }))).toEqual(["a"]);
	});

	test("a muted piece is left out, and those around it do not touch", () => {
		expect(heard(piece("a", 0, 3, 0), piece("b", 3, 2, 3, { params: { muted: true } }), piece("c", 5, 2, 5)).map(([id]) => id)).toEqual(["a", "c"]);
		expect(heard(video("v", 0, 4))).toEqual([]);
		// How a piece looks is not heard.
		expect(heard(piece("a", 0, 3, 0, { hidden: true }), piece("b", 3, 2, 3, { params: { opacity: 0.5 } }))).toHaveLength(1);
	});
});
