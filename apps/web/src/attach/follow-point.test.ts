import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { toast } from "sonner";
import { grownThen, middleThen, turningFilm } from "@/reframe/__tests__/turning-film";
import type { GraySource } from "@/reframe/track-through";
import { buildTransformGesturePatch, captureTransformGestureTarget } from "@/preview/transform-gesture";
import type { VisualElement } from "@/timeline";
import { fixture, rect, scene, t, text, video } from "@/timeline/__tests__/compound-fixtures";
import { elementsById, poseAt } from "./follow";
import { ungrown } from "./point-growth";
import { lostStretches } from "./point-path";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { followPoint, stopFollowing } = await import("./follow-point");
const { pointVideos, startPointPick, stopPointPick, usePointPick } = await import("./point-pick");
afterEach(() => { stopPointPick(); EditorCore.reset(); mock.restore(); });

const TITLE = { trackId: "t-text", elementId: "title" };
/** A title from 1 to 3 s over a film of 4 s. */
function setup({ hidden = false } = {}) {
	const scenes = [scene("main", {
		...fixture()[0].tracks,
		overlay: [
			{ id: "t-text", name: "Text", type: "text", hidden: false, elements: [{ ...text("title", 1, 2), params: { content: "title", "transform.positionX": 100 } }] },
			{ id: "t-film", name: "Film", type: "video", muted: false, hidden, elements: [video("film", 0, 4)] },
		],
	} as never)];
	scenes[0].tracks.main = { ...scenes[0].tracks.main, elements: [] };
	const editor = EditorCore.getInstance();
	editor.save.stop();
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
	} as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	const film = elementsById(scenes[0].tracks).get("film") as { mediaId: string };
	spyOn(editor.media, "getAssets").mockReturnValue([{ id: film.mediaId, name: "Film", type: "video", width: 320, height: 180, file: new File([], "film.mp4") }] as never);
	return editor;
}
type Editor = ReturnType<typeof setup>;
const tracksOf = (editor: Editor) => editor.scenes.getActiveScene().tracks;
const title = (editor: Editor) => elementsById(tracksOf(editor)).get("title") as VisualElement;

/** A film of a speckled square that goes right by 40 pixels a second; gone between `from` and `to` seconds. */
const speckle = (x: number, y: number) => { const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return (n - Math.floor(n)) * 200 + 30; };
const film = ({ gone = [9, 9], closed }: { gone?: [number, number]; closed?: () => void } = {}) => async (): Promise<GraySource> => ({
	async *frames(times) {
		for (const time of times) {
			const data = new Uint8Array(320 * 180).fill(90);
			const left = 60 + 40 * time;
			for (let y = 70; y < 110; y++) for (let x = Math.ceil(left); x < left + 40; x++) {
				if (time >= gone[0] && time < gone[1]) continue;
				// Soft squares, the same wherever it is.
				const [u, v] = [(x - left) / 5, (y - 70) / 5], [i, j] = [Math.floor(u), Math.floor(v)], [a, b] = [u - i, v - j];
				data[y * 320 + x] = (speckle(i, j) * (1 - a) + speckle(i + 1, j) * a) * (1 - b) + (speckle(i, j + 1) * (1 - a) + speckle(i + 1, j + 1) * a) * b;
			}
			yield { time, width: 320, height: 180, data };
		}
	},
	close: () => closed?.(),
});
/** Its middle at a moment, as a share of the picture. */
const middle = (seconds: number) => ({ x: (60 + 40 * seconds + 20) / 320, y: 0.5 });
const PICK = { follower: "title", video: "film", at: t(2), point: middle(2) };

describe("a clip put on a point of a video", () => {
	test("goes with it from its first to its last frame, in one undo step", async () => {
		const editor = setup();
		const before = tracksOf(editor);
		const closed = mock(() => {});
		const result = await followPoint(editor, { ...PICK, open: film({ closed }) });
		expect(result).toMatchObject({ ok: true, lost: [], lostShare: 0 });
		expect(closed).toHaveBeenCalledTimes(1);
		const xs = [1, 2, 2.9].map((at) => poseAt(title(editor), tracksOf(editor), t(at), false).x);
		// 40 of 320 pixels a second are 240 of 1920.
		expect(xs[1]).toBeCloseTo(100, 0);
		expect(Math.abs(xs[0] + 140)).toBeLessThan(3);
		expect(Math.abs(xs[2] - 316)).toBeLessThan(3);
		editor.command.undo();
		expect(tracksOf(editor)).toEqual(before);
	});

	test("lost on the way it waits there; picked again, the same clip goes on; dragged, its whole way moves", async () => {
		const editor = setup();
		const lost = await followPoint(editor, { ...PICK, at: t(1), point: middle(1), open: film({ gone: [2, 9] }) });
		expect(lost).toMatchObject({ ok: true, lost: [{ from: t(2) - t(1) / 30 }] });
		expect(lostStretches(title(editor))).toHaveLength(1);
		// The click lands a little beside it: the clip does not jump by that.
		expect(await followPoint(editor, { ...PICK, at: t(2.5), point: { x: middle(2.5).x + 0.012, y: 0.48 }, again: true, open: film() })).toMatchObject({ ok: true, lost: [] });
		expect(lostStretches(title(editor))).toEqual([]);
		const late = poseAt(title(editor), tracksOf(editor), t(2.9), false);
		expect([Math.abs(late.x - (100 + 1.9 * 240)), Math.abs(late.y)].every((off) => off < 3)).toBe(true);

		const count = () => (title(editor).animations?.["transform.positionX"] as { keys: unknown[] }).keys.length;
		const keys = count();
		const target = captureTransformGestureTarget({ element: title(editor), timelineTime: t(1.7), tracks: tracksOf(editor) });
		const patch = buildTransformGesturePatch({ target, values: { "transform.positionY": target.values["transform.positionY"] - 70 } });
		const was = title(editor).attachedTo!.offset!;
		editor.timeline.updateElements({ updates: [{ ...TITLE, patch }] });
		expect(count()).toBe(keys);
		expect(title(editor).attachedTo!.offset).toEqual({ x: was.x, y: was.y - 70 });
		for (const at of [1, 2, 2.9]) expect(poseAt(title(editor), tracksOf(editor), t(at), false).y).toBeCloseTo(-70, 0);

		editor.playback.seek({ time: t(2) });
		const there = poseAt(title(editor), tracksOf(editor), t(2), false).x;
		stopFollowing(editor, TITLE);
		expect([title(editor).attachedTo, title(editor).animations]).toEqual([undefined, undefined]);
		expect(poseAt(title(editor), tracksOf(editor), t(1), false).x).toBeCloseTo(there, 0);
	});

	test("also grows and turns with it; resized, turned and dragged, it does so from where it is put", async () => {
		const editor = setup();
		const pick = { ...PICK, point: middleThen(2), size: true, turn: true };
		expect(await followPoint(editor, { ...pick, open: async () => turningFilm([2.4, 9]) })).toMatchObject({ ok: true, lost: [{}] });
		// Picked again a little beside it, with the thing larger and further round by then.
		expect(await followPoint(editor, { ...pick, at: t(2.7), point: { x: middleThen(2.7).x + 0.01, y: 0.49 }, again: true, size: false, turn: false, open: async () => turningFilm() })).toMatchObject({ ok: true, lost: [] });
		/** How the title is at a moment, as against the thing as it was at the pick. */
		const now = (seconds: number) => {
			const pose = poseAt(title(editor), tracksOf(editor), t(seconds), false), is = grownThen(seconds);
			const away = ungrown({ x: pose.x - (middleThen(seconds).x - 0.5) * 1920, y: pose.y }, is);
			return [away.x, away.y, (pose.scaleX / is.scale) * 100, (pose.scaleY / is.scale) * 100, pose.rotate - is.turn];
		};
		const expectAll = (is: number[]) => { for (const at of [1, 1.6, 2, 2.6, 2.9]) for (const [i, value] of now(at).entries()) expect(Math.abs(value - is[i])).toBeLessThan([5, 5, 2.5, 2.5, 1.5][i]); };
		const [x] = now(2);
		expectAll([x, 0, 100, 100, 0]);

		const by = (seconds: number, change: (values: Record<string, number>) => Record<string, number>) => {
			const target = captureTransformGestureTarget({ element: title(editor), timelineTime: t(seconds), tracks: tracksOf(editor) });
			editor.timeline.updateElements({ updates: [{ ...TITLE, patch: buildTransformGesturePatch({ target, values: change(target.values as never) }) }] });
		};
		const times = (...paths: string[]) => JSON.stringify(paths.map((path) => (title(editor).animations![path] as { keys: { time: number }[] }).keys.map(({ time }) => time)));
		const keys = times("transform.scaleX", "transform.rotate");
		by(1.3, (values) => ({ "transform.scaleX": values["transform.scaleX"] * 1.5, "transform.scaleY": values["transform.scaleY"] * 1.5 }));
		expectAll([x, 0, 150, 150, 0]);
		by(2.6, (values) => ({ "transform.rotate": values["transform.rotate"] + 30 }));
		expectAll([x, 0, 150, 150, 30]);
		// To the right by 60 pixels at 2.5 s, where the thing is larger and further round than at the pick.
		const further = ungrown({ x: 60, y: 0 }, grownThen(2.5));
		by(2.5, (values) => ({ "transform.positionX": values["transform.positionX"] + 60 }));
		expectAll([x + further.x, further.y, 150, 150, 30]);
		// Only the keyframes of its place can be more, for its way around the thing.
		expect(times("transform.scaleX", "transform.rotate")).toBe(keys);
		expect(title(editor).attachedTo!.size).toBeCloseTo(1.5, 1);
		expect(title(editor).attachedTo!.turn).toBeCloseTo(30, 0);

		stopFollowing(editor, TITLE);
		expect(title(editor).animations).toBeUndefined();
	});

	test("changes nothing when it is stopped, the spot is plain, it is gone at once, or the video was cut meanwhile", async () => {
		const editor = setup();
		const before = tracksOf(editor);
		const stop = new AbortController();
		expect(await followPoint(editor, { ...PICK, open: film(), signal: stop.signal, onProgress: (done) => { if (done === 3) stop.abort(); } })).toEqual({ ok: false, reason: "stopped" });
		expect(await followPoint(editor, { ...PICK, point: { x: 0.1, y: 0.1 }, open: film() })).toEqual({ ok: false, reason: "no-detail" });
		let first = true;
		const once = async (): Promise<GraySource> => { const source = await film()(); return { ...source, async *frames(times) { for await (const frame of source.frames(times)) { yield first ? frame : { ...frame, data: new Uint8Array(320 * 180).fill(90) }; first = false; } } }; };
		expect(await followPoint(editor, { ...PICK, open: once })).toEqual({ ok: false, reason: "lost" });
		expect(tracksOf(editor)).toBe(before);
		const cut = followPoint(editor, { ...PICK, open: film() });
		editor.timeline.updateElements({ updates: [{ trackId: "t-film", elementId: "film", patch: { duration: t(3.5) } }] });
		expect(await cut).toEqual({ ok: false, reason: "gone" });
		expect(title(editor).attachedTo).toBeUndefined();
		// Let go while it is put back on the point: it stays let go.
		expect(await followPoint(editor, { ...PICK, open: film() })).toMatchObject({ ok: true });
		const again = followPoint(editor, { ...PICK, at: t(2.5), point: middle(2.5), again: true, open: film() });
		stopFollowing(editor, TITLE);
		expect(await again).toEqual({ ok: false, reason: "gone" });
		expect(title(editor).attachedTo).toBeUndefined();
	});
});

describe("picking the point", () => {
	test("goes to the first moment both show, waits for the click, and says so where there is no video", () => {
		const editor = setup();
		startPointPick(editor, TITLE);
		expect(usePointPick.getState().waiting).toMatchObject({ clip: TITLE, again: false });
		expect(editor.playback.getCurrentTime()).toBe(t(1));
		stopPointPick();
		EditorCore.reset();
		mock.restore();
		const said = spyOn(toast, "info").mockImplementation(() => "");
		startPointPick(setup({ hidden: true }), TITLE);
		expect(usePointPick.getState().waiting).toBeNull();
		expect(said).toHaveBeenCalledTimes(1);
	});

	test("not in a video that follows the clip itself, nor one that plays at another time", () => {
		const { tracks } = scene("main", {
			...fixture()[0].tracks, overlay: [
				{ id: "a", name: "", type: "graphic", hidden: false, elements: [rect("box", 0, 2)] },
				{ id: "b", name: "", type: "video", muted: false, hidden: false, elements: [{ ...video("carried", 0, 2), attachedTo: { to: ["box"], rest: {} } }, video("later", 2, 2)] },
				{ id: "c", name: "", type: "video", muted: false, hidden: false, elements: [video("there", 1, 2)] },
			],
		} as never);
		tracks.main = { ...tracks.main, elements: [] };
		expect(pointVideos({ tracks, clip: elementsById(tracks).get("box")! }).map(({ id }) => id)).toEqual(["there"]);
	});
});
