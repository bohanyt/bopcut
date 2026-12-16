import { describe, expect, test } from "bun:test";
import type { CompoundElement, TScene } from "@/timeline";
import { getHost, t } from "@/timeline/__tests__/compound-fixtures";
import { angleOf } from "./angles";
import { cutInto, FPS, multicam, pieceOf } from "./__tests__/multicam-fixtures";
import { choiceEnd, hasPictureAt, pieceAt, switchAngles } from "./switch";

type Pieces = readonly (readonly [number, number, number])[];
const main = (scenes: TScene[]) => getHost(scenes).tracks.main.elements as CompoundElement[];
const contentOf = (scenes: TScene[]) => scenes.find(({ multicam: made }) => made)!;
const read = (scenes: TScene[], pieces: readonly CompoundElement[]) => pieces.map((piece) => {
	expect(piece.trimStart).toBe(piece.startTime);
	return [piece.startTime / t(1), (piece.startTime + piece.duration) / t(1), angleOf(contentOf(scenes), piece)!.number];
});
const change = (scenes: TScene[], options: Partial<Parameters<typeof switchAngles>[0]>) => {
	let next = 0;
	return switchAngles({ tracks: getHost(scenes).tracks, scenes, sceneId: contentOf(scenes).id, cuts: [], to: Infinity, fps: FPS, newId: () => `new-${++next}`, ...options });
};
/** What a press on an angle does: from the playhead to the next cut, or on the whole piece. */
const press = (scenes: TScene[], time: number, number: number, whole = false) => {
	const { piece, ref } = pieceAt({ tracks: getHost(scenes).tracks, scenes, time: t(time) })!;
	return change(scenes, { trackId: ref.trackId, cuts: [{ time: whole ? piece.startTime : t(time), number }], to: piece.startTime + piece.duration, whole, person: true });
};

// Host has a picture for 0-60 s, Guest for 4.5-54.5 s.
describe("one press", () => {
	const rows: [string, Pieces, number, number, boolean, Pieces][] = [
		["cuts at the playhead and shows until the next cut", [[0, 20, 1], [20, 60, 2]], 8, 2, false, [[0, 8, 1], [8, 60, 2]]],
		["in the middle of a longer timeline", [[0, 10, 2], [10, 30, 1], [30, 60, 2]], 20, 2, false, [[0, 10, 2], [10, 20, 1], [20, 60, 2]]],
		["on a piece's first frame changes it, without a cut", [[0, 10, 1], [10, 30, 1], [30, 60, 1]], 10, 2, false, [[0, 10, 1], [10, 30, 2], [30, 60, 1]]],
		["back to the angle before joins the two again", [[0, 10, 1], [10, 30, 2]], 10, 1, false, [[0, 30, 1]]],
		["of the angle that shows changes nothing", [[0, 10, 1], [10, 30, 2]], 15, 2, false, [[0, 10, 1], [10, 30, 2]]],
		["leaves the cuts elsewhere, also between the same angle", [[0, 5, 1], [5, 10, 1], [10, 30, 1], [30, 40, 1], [40, 60, 1]], 20, 2, false, [[0, 5, 1], [5, 10, 1], [10, 20, 1], [20, 30, 2], [30, 40, 1], [40, 60, 1]]],
		["ends with the recording, where the angle before comes back", [[0, 60, 1]], 50, 2, false, [[0, 50, 1], [50, 54.5, 2], [54.5, 60, 1]]],
		["on the whole piece cuts nothing", [[0, 10, 1], [10, 30, 1], [30, 60, 2]], 20, 2, true, [[0, 10, 1], [10, 60, 2]]],
		["on the whole piece leaves the part that was not recorded empty", [[0, 60, 1]], 20, 2, true, [[0, 60, 2]]],
	];
	test.each(rows)("%s", (_, pieces, time, number, whole, expected) => {
		const scenes = cutInto(multicam().scenes, pieces);
		const { tracks } = press(scenes, time, number, whole);
		expect(read(scenes, tracks.main.elements as CompoundElement[])).toEqual(expected as never);
		if (JSON.stringify(pieces) === JSON.stringify(expected)) expect(tracks).toBe(getHost(scenes).tracks);
	});

	test("says where the recording ended and what comes back", () => {
		expect(press(cutInto(multicam().scenes, [[0, 60, 1]]), 50, 2).ended).toEqual([{ time: t(54.5), number: 2, back: 1 }]);
	});

	test("what a piece is stays: its id and look on the first part, the trim on both, nothing else on the track", () => {
		const scenes = cutInto(multicam().scenes, [[0, 60, 1]]);
		main(scenes)[0].params = { ...main(scenes)[0].params, opacity: 0.5 };
		const [left, right] = press(scenes, 8, 2).tracks.main.elements as CompoundElement[];
		expect([left.id, right.id, left.name, right.name]).toEqual([pieceOf(scenes).id, "new-1", "Episode", "Episode"]);
		// The guest's recording ends at 54.5 s.
		expect([left.trimEnd, right.trimEnd, right.params.opacity]).toEqual([t(52), t(5.5), 0.5] as never);
	});
});

describe("a choice lasts until the next cut that somebody made", () => {
	const rows: [string, Pieces, number, number][] = [
		["the next cut", [[0, 10, 1], [10, 30, 2], [30, 60, 1]], 15, 30],
		["past the place where its recording ends and the angle before stands in", [[0, 10, 1], [10, 54.5, 2], [54.5, 60, 1]], 15, 60],
		["not past it when the piece before shows something else", [[0, 10, 2], [10, 60, 1]], 5, 10],
		["the stand-in itself ends at its own cut", [[0, 10, 1], [10, 54.5, 2], [54.5, 60, 1]], 55, 60],
		["not over a piece that shows later material", [[0, 10, 1], [10, 50, 2], [50, 60, 1]], 15, 50],
	];
	test.each(rows)("%s", (_, pieces, time, end) => {
		const scenes = cutInto(multicam().scenes, pieces);
		const { piece, ref, scene } = pieceAt({ tracks: getHost(scenes).tracks, scenes, time: t(time) })!;
		expect(choiceEnd({ tracks: getHost(scenes).tracks, scene, trackId: ref.trackId, piece, fps: FPS }) / t(1)).toBe(end);
	});

	test("a clip's first piece goes past it only where the first angle with a picture stands in", () => {
		const end = (next: string) => {
			const scenes = cutInto(multicam().scenes, [[5, 54.5, 2], [54.5, 60, 1]]);
			const content = contentOf(scenes);
			content.tracks.overlay = [{ ...content.tracks.overlay.find(({ id }) => id === "angle-1")!, id: "angle-9" }, ...content.tracks.overlay];
			content.multicam = { angles: [...content.multicam!.angles, "angle-9"] };
			main(scenes)[1].angle = next;
			const { piece, ref, scene } = pieceAt({ tracks: getHost(scenes).tracks, scenes, time: t(10) })!;
			return choiceEnd({ tracks: getHost(scenes).tracks, scene, trackId: ref.trackId, piece, fps: FPS }) / t(1);
		};
		expect([end("angle-1"), end("angle-9")]).toEqual([60, 54.5]);
	});

	test("a camera that stops and goes on again is one choice, with what stands in between", () => {
		const scenes = cutInto(multicam().scenes, [[0, 10, 1], [10, 20, 2], [20, 22, 1], [22, 40, 2], [40, 60, 1]]);
		const guest = contentOf(scenes).tracks.overlay.find(({ id }) => id === "angle-2")!;
		const [clip] = guest.elements;
		guest.elements = [{ ...clip, duration: t(15.5) }, { ...clip, id: "again", startTime: t(22), duration: t(30) }] as never;
		const { piece, ref, scene } = pieceAt({ tracks: getHost(scenes).tracks, scenes, time: t(12) })!;
		const end = (edit: (scenes: TScene[]) => void = () => {}) => { edit(scenes); return choiceEnd({ tracks: getHost(scenes).tracks, scene, trackId: ref.trackId, piece, fps: FPS }) / t(1); };
		expect(end()).toBe(40);
		expect(end((all) => { main(all)[2].locked = true; })).toBe(20);
	});
});

test("a piece keeps its name when the ones around it change", () => {
	const scenes = cutInto(multicam().scenes, [[0, 10, 1], [10, 30, 1], [30, 60, 1]]);
	main(scenes)[1].name = "Interview";
	const { tracks } = change(scenes, { cuts: [[0, 1], [10, 2], [20, 1]].map(([time, number]) => ({ time: t(time), number })) });
	expect(tracks.main.elements.map(({ name }) => name)).toEqual(["Episode", "Interview", "Interview"]);
});

describe("pieces that do not become one", () => {
	const pieces: Pieces = [[0, 10, 1], [10, 30, 2]];
	const joined = (edit: (pieces: CompoundElement[], scenes: TScene[]) => void) => {
		const scenes = cutInto(multicam().scenes, pieces);
		edit(main(scenes), scenes);
		return (press(scenes, 10, 1).tracks.main.elements as CompoundElement[]).length;
	};
	test("another look, keyframes, a section taken out, a transition or an attached clip at the cut", () => {
		expect(joined(() => {})).toBe(1);
		expect(joined(([, second]) => { second.params = { ...second.params, volume: -6 }; })).toBe(2);
		expect(joined(([, second]) => { second.animations = { opacity: {} } as never; })).toBe(2);
		expect(joined(([, second]) => { second.trimStart = t(12); })).toBe(2);
		for (const link of [{ transitionOf: "piece-2" }, { transitionFrom: "piece-2" }, { attachedTo: { to: ["piece-2"], rest: {} } }]) {
			expect(joined(([, second], scenes) => { getHost(scenes).tracks.overlay.unshift({ id: "t-link", name: "", type: "video", muted: true, hidden: false, elements: [{ ...second, id: "link", startTime: t(40), ...link }] } as never); })).toBe(2);
		}
	});
});

describe("a whole list", () => {
	const scenes = cutInto(multicam().scenes, [[0, 10, 1], [10, 12, 1], [12, 60, 2]]);
	const cuts = [[0, 1], [12.4, 2], [18, 1]].map(([time, number]) => ({ time: t(time), number }));

	test("is what shows from its first time on, and the same list again changes nothing", () => {
		const { tracks } = change(scenes, { cuts });
		expect(read(scenes, tracks.main.elements as CompoundElement[])).toEqual([[0, 12.4, 1], [12.4, 18, 2], [18, 60, 1]]);
		expect(change(scenes.map((scene) => (scene.id === "main" ? { ...scene, tracks } : scene)), { cuts }).tracks).toBe(tracks);
	});

	test("until `to`, with what comes after as it was", () => {
		expect(read(scenes, change(scenes, { cuts: cuts.slice(1), to: t(30) }).tracks.main.elements as CompoundElement[])).toEqual([[0, 10, 1], [10, 12, 1], [12, 18, 2], [18, 30, 1], [30, 60, 2]]);
	});

	test("keeps the cuts where a section was taken out, and goes on with its angle after them", () => {
		const taken = cutInto(multicam().scenes, [[0, 10, 1], [10, 30, 1]]);
		main(taken)[1].trimStart = t(20);
		const shown = (change(taken, { cuts: [{ time: 0, number: 1 }, { time: t(8), number: 2 }] }).tracks.main.elements as CompoundElement[]).map((piece) => [piece.startTime / t(1), piece.trimStart / t(1), angleOf(contentOf(taken), piece)!.number]);
		expect(shown).toEqual([[0, 0, 1], [8, 8, 2], [10, 20, 2]]);
	});

	test("leaves pieces that are kept, and their cuts", () => {
		const { tracks } = change(scenes, { cuts: [{ time: 0, number: 2 }], keeps: ({ startTime }) => startTime === t(10) });
		expect(read(scenes, tracks.main.elements as CompoundElement[])).toEqual([[0, 4.5, 1], [4.5, 10, 2], [10, 12, 1], [12, 54.5, 2], [54.5, 60, 1]]);
	});
});

describe("marks and names", () => {
	const scenes = cutInto(multicam().scenes, [[0, 60, 1]]).map((scene) => (scene.id === "main" ? { ...scene, tracks: { ...scene.tracks, main: { ...scene.tracks.main, elements: main([scene]).map((piece) => ({ ...piece, agentId: "pod" })) } } } : scene)) as TScene[];
	test("a press marks what it changed on an agent's pieces; an agent's list names its own", () => {
		const mine = press(scenes, 8, 2).tracks.main.elements as CompoundElement[];
		expect(mine.map(({ agentId, humanFields }) => [agentId, humanFields])).toEqual([["pod", ["duration"]], ["new-1", ["angle", "duration", "start", "trimStart"]], ["new-2", ["duration", "start", "trimStart"]]]);
		let n = 1;
		const out = change(scenes, { cuts: [{ time: t(8), number: 2 }], to: t(20), agentIdFor: (id) => `${id}~${++n}` });
		expect((out.tracks.main.elements as CompoundElement[]).map(({ agentId, humanFields }) => [agentId, humanFields])).toEqual([["pod", undefined], ["pod~2", undefined], ["pod~3", undefined]]);
		expect(out.pieces).toEqual([{ id: "new-1", from: pieceOf(scenes).id }, { id: "new-2", from: pieceOf(scenes).id }]);
	});
});

test("the piece under a time, its lock, and whether an angle was recorded then", () => {
	const scenes = cutInto(multicam().scenes, [[0, 10, 1], [10, 60, 2]]);
	const at = (time: number, tracks = getHost(scenes).tracks) => pieceAt({ tracks, scenes, time: t(time) });
	expect([at(9)?.ref.elementId, at(10)?.ref.elementId, at(60)]).toEqual([pieceOf(scenes).id, "piece-2", null]);
	expect([at(9)?.locked, at(9, { ...getHost(scenes).tracks, main: { ...getHost(scenes).tracks.main, locked: true } })?.locked]).toEqual([false, true]);
	const { scene, piece } = at(20)!;
	expect([4, 4.5, 54, 54.5].map((time) => hasPictureAt(scene, piece, 2, t(time)))).toEqual([false, true, true, false]);
	expect(hasPictureAt(scene, piece, 3, t(20))).toBe(false);
});
