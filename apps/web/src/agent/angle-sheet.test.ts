import { describe, expect, test } from "bun:test";
import { angleOf } from "@/multicam/angles";
import { cutInto, multicam } from "@/multicam/__tests__/multicam-fixtures";
import type { CompoundElement, TScene } from "@/timeline";
import { t, video } from "@/timeline/__tests__/compound-fixtures";
import { type AngleView, angleViews, drawAngleSheet, sheetLayout } from "./angle-sheet";

const WIDE = { width: 1920, height: 1080 }, TALL = { width: 1080, height: 1920 };
const contentOf = (scenes: TScene[]) => scenes.find((scene) => scene.multicam)!;
const chosen = (scenes: TScene[], index = 0) => angleOf(contentOf(scenes), scenes.find(({ id }) => id === "main")!.tracks.main.elements[index] as CompoundElement)!.number;

describe("the angles at a time", () => {
	const scenes = cutInto(multicam().scenes, [[0, 10, 1], [10, 60, 2]]);
	const at = (seconds: number, from = scenes) => angleViews({ scenes: from, rootSceneId: "main", time: t(seconds) });
	const seen = (views: AngleView[]) => views.map(({ number, name, shows, scenes: each }) => [number, name, shows, !!each]);

	test("are those of the clip that shows there, with the one chosen and the one that recorded nothing", () => {
		expect(seen(at(9.9))).toEqual([[1, "Host", true, true], [2, "Guest", false, true]]);
		expect(seen(at(10))).toEqual([[1, "Host", false, true], [2, "Guest", true, true]]);
		// Guest was recorded from 4.5 to 54.5 s.
		expect(seen(at(2))).toEqual([[1, "Host", true, true], [2, "Guest", false, false]]);
		expect(at(60)).toEqual([]);
		expect(angleViews({ scenes, rootSceneId: "gone", time: t(1) })).toEqual([]);
	});

	test("are each shown by that piece only, and the project itself stays as it is", () => {
		const before = structuredClone(scenes);
		const [host, guest] = at(5);
		expect([chosen(host.scenes!), chosen(host.scenes!, 1)]).toEqual([1, 2]);
		expect([chosen(guest.scenes!), chosen(guest.scenes!, 1)]).toEqual([2, 2]);
		expect(contentOf(guest.scenes!)).toBe(contentOf(scenes));
		expect(scenes).toEqual(before);
	});

	test("come from the topmost clip that is not hidden, under a clip of another kind", () => {
		const main = scenes.find(({ id }) => id === "main")!;
		const above = (more: object) => scenes.map((scene) => (scene === main ? { ...main, tracks: { ...main.tracks, overlay: [
			{ id: "t-card", name: "Card", type: "video", muted: false, hidden: false, elements: [video("card", 0, 20)] },
			{ id: "t-top", name: "Top", type: "video", muted: false, hidden: false, elements: [{ ...main.tracks.main.elements[1], id: "top", startTime: t(0) }], ...more },
		] } } as TScene : scene));
		expect(at(5, above({})).map(({ shows }) => shows)).toEqual([false, true]);
		expect(at(5, above({ hidden: true })).map(({ shows }) => shows)).toEqual([true, false]);
	});
});

test("a sheet has the width that was asked for and the shape of a screen", () => {
	const grid = (count: number, frame = WIDE) => { const { columns, width, height } = sheetLayout({ count, frame, width: 960 }); return [columns, width, height]; };
	expect([1, 2, 3, 4, 5, 9].map((count) => grid(count))).toEqual([[1, 960, 540], [2, 960, 269], [2, 960, 542], [2, 960, 542], [3, 960, 360], [3, 960, 542]]);
	expect([2, 3, 4, 9].map((count) => grid(count, TALL))).toEqual([[2, 960, 850], [3, 960, 564], [4, 960, 421], [6, 960, 558]]);
});

test("draws each angle with its number and name, a border around the one that shows, and words where there is none", async () => {
	const drawn: unknown[][] = [];
	const note = (name: string) => (...args: unknown[]) => { drawn.push([name, ...args.map((arg) => (typeof arg === "number" ? Math.round(arg) : arg))]); };
	const context = { fillRect: () => {}, drawImage: note("image"), strokeRect: note("border"), fillText: note("text"), measureText: () => ({ width: 60 }) };
	const canvas = { width: 0, height: 0, getContext: () => context } as unknown as HTMLCanvasElement;
	const views: AngleView[] = [{ number: 1, name: "Host", shows: false, scenes: [] }, { number: 2, name: "Guest", shows: true, scenes: [] }, { number: 3, name: "A very long name of a camera in the room", shows: false, scenes: null }];
	let open = 0;
	const capture = async () => { expect(open++).toBe(0); return { close: () => { open--; } } as ImageBitmap; };
	await drawAngleSheet({ canvas, views, frame: WIDE, width: 960, limit: 4096, capture });
	expect([canvas.width, canvas.height]).toEqual([960, 542]);
	expect(drawn.filter(([name]) => name === "image").map((args) => args.slice(2))).toEqual([[0, 0, 478, 269], [482, 0, 478, 269]]);
	expect(drawn.filter(([name]) => name === "border").map((args) => args.slice(1, 3))).toEqual([[485, 3]]);
	expect(drawn.filter(([name]) => name === "text").map(([, text]) => text)).toEqual(["1 Host", "2 Guest", "not recorded here", "3 A very long name of a camer…"]);
	// A browser with small surfaces gets a smaller sheet, not a failed one.
	await drawAngleSheet({ canvas, views, frame: WIDE, width: 960, limit: 400, capture });
	expect([canvas.width, canvas.height]).toEqual([400, 226]);
});
