import { afterEach, expect, mock, spyOn, test } from "bun:test";
import type { CompoundElement, TScene } from "@/timeline";
import { getHost, t } from "@/timeline/__tests__/compound-fixtures";
import type { FineTrimFrames, Shot } from "@/timeline/fine-trim-frames";
import { cutInto, FPS, multicam } from "./__tests__/multicam-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { useProxyStore } = await import("@/services/proxies/client");
const { pictureShown } = await import("@/preview/picture-shown");
const { angleShots, startAngleStills } = await import("./angle-stills");

const stops: (() => void)[] = [];
afterEach(() => {
	for (const stop of stops.splice(0).reverse()) stop();
	useProxyStore.setState({ ready: new Map() });
	EditorCore.reset();
});

const contentOf = (scenes: TScene[]) => scenes.find((scene) => scene.multicam)!;

test("every camera that was recording then gives its own moment", () => {
	// The clip was moved: 10 s of the timeline is 3 s of the recordings. The guest comes in at 4.5 s.
	const scenes = cutInto(multicam().scenes, [[0, 60, 1]]);
	const piece = { ...(getHost(scenes).tracks.main.elements[0] as CompoundElement), startTime: t(10), trimStart: t(3) };
	const read = (seconds: number) => angleShots(contentOf(scenes), piece, t(seconds)).map(({ cell, time }) => [cell, time / t(1)]);
	expect(read(10)).toEqual([["angle-1", 3]]);
	expect(read(13)).toEqual([["angle-1", 6], ["angle-2", 1.5]]);
});

function started(ready: boolean | "first", playing = false) {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scenes = cutInto(multicam().scenes, [[0, 60, 1]]);
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main", settings: { fps: FPS, canvasSize: { width: 1920, height: 1080 } },
	} as never });
	editor.scenes.setScenes({ scenes, activeSceneId: "main" });
	const files = ["media-cam-1", "media-cam-2"].map((id) => ({ id, file: { name: id } }));
	const media = spyOn(editor.media, "getAssets").mockReturnValue(files as never);
	const isPlaying = spyOn(editor.playback, "getIsPlaying").mockImplementation(() => playing);
	if (ready) useProxyStore.setState({ ready: new Map(files.slice(0, ready === "first" ? 1 : 2).map(({ id, file }) => [id, { file, info: {} }])) as never });
	const asked: number[] = [];
	const cells: string[][] = [];
	let rests = 0;
	let gone = 0;
	const reading = { busy: false };
	const open = () => ({ get busy() { return reading.busy; }, request: (shots: Shot<string>[]) => { asked.push(shots[0].time / t(1)); cells.push(shots.map(({ cell }) => cell)); }, rest: () => { rests++; }, dispose: () => { gone++; } }) as unknown as FineTrimFrames<string>;
	const stop = startAngleStills({ editor, height: 90, draw: () => {}, open });
	stops.push(stop, () => { media.mockRestore(); isPlaying.mockRestore(); });
	const first = asked.splice(0);
	return { editor, first, asked, cells, reading, stop, rests: () => rests, gone: () => gone, play: (on: boolean) => { playing = on; (editor.playback as unknown as { notify(): void }).notify(); } };
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("with small previews they follow the playhead; without, they wait until it rests", async () => {
	const quick = started(true);
	for (const seconds of [5, 6, 7]) quick.editor.playback.seek({ time: t(seconds) });
	expect(quick.asked).toEqual([5, 6, 7]);
	quick.stop();
	expect(quick.gone()).toBe(1);
	quick.editor.playback.seek({ time: t(8) });
	expect(quick.asked).toHaveLength(3);
	for (const stop of stops.splice(0).reverse()) stop();
	EditorCore.reset();
	useProxyStore.setState({ ready: new Map() });

	const slow = started(false);
	for (const seconds of [5, 6, 7]) slow.editor.playback.seek({ time: t(seconds) });
	expect(slow.asked).toEqual([]);
	await wait(260);
	expect(slow.asked).toEqual([7]);
});

test("during playback recordings without small previews are not read, and their decoders are closed", async () => {
	const { editor, asked, play, rests } = started(false);
	editor.playback.seek({ time: t(5) });
	play(true);
	editor.playback.seek({ time: t(6) });
	await wait(260);
	expect([asked, rests()]).toEqual([[], 1]);
	play(false);
	await wait(260);
	expect([asked, rests()]).toEqual([[6], 1]);
});

test("opened during playback, only small previews are read", () => {
	expect(started(true, true).first).toEqual([0]);
	for (const stop of stops.splice(0).reverse()) stop();
	EditorCore.reset();
	useProxyStore.setState({ ready: new Map() });
	expect(started(false, true).first).toEqual([]);
});

test("during playback the small previews are read after the picture, and not while the last ones still are", () => {
	const { editor, asked, play, reading, rests } = started(true);
	const clock = spyOn(performance, "now").mockReturnValue(0);
	stops.push(() => clock.mockRestore());
	play(true);
	const show = (from: number, to: number) => { for (let frame = from; frame < to; frame++) { clock.mockReturnValue((frame * 1000) / 30); editor.playback.seek({ time: t(5 + frame / 30) }); pictureShown(); } };
	show(0, 30);
	expect(asked).toHaveLength(15);
	expect(asked.slice(0, 2)).toEqual([5, 5 + 2 / 30]);
	reading.busy = true;
	show(30, 60);
	expect(asked).toHaveLength(15);
	play(false);
	expect([asked.length, asked.at(-1), rests()]).toEqual([16, 5 + 59 / 30, 0]);
});

test("an angle whose small preview is ready moves; the other one waits for the pause", async () => {
	const { editor, cells, play } = started("first");
	cells.splice(0);
	play(true);
	editor.playback.seek({ time: t(8) });
	pictureShown();
	expect(cells).toEqual([["angle-1"]]);
	play(false);
	await wait(260);
	expect(cells.at(-1)).toEqual(["angle-1", "angle-2"]);
});
