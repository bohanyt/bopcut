import { expect, test } from "bun:test";
import type { TimelineElement, TScene } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { lostSoundLines, lostSounds, type ReadSound } from "./covered-sounds";
import type { ReviewMedia } from "./review-checks";

const signal = new AbortController().signal, ticks = (seconds: number) => seconds * TICKS_PER_SECOND;
const media: ReviewMedia[] = [
	{ id: "voice", name: "Voice", type: "audio", duration: 60, audioTrack: 0 },
	{ id: "boom", name: "Boom", type: "audio", duration: 2, audioTrack: 0 },
	{ id: "stream", name: "Stream", type: "audio", duration: 300, audioTrack: 0 },
] as unknown as ReviewMedia[];
const sound = (id: string, mediaId: string, at: number, length: number, params: Record<string, unknown> = {}, more: object = {}) => ({
	id, agentId: id, type: "audio", sourceType: "upload", mediaId, name: id, startTime: ticks(at), duration: ticks(length), trimStart: 0, trimEnd: 0,
	params: { volume: 0, ...params }, ...more,
}) as unknown as TimelineElement;
const scene = (...elements: TimelineElement[]) => ({
	id: "main", name: "Main", isMain: true, tracks: { overlay: [], main: { id: "m", name: "Main", type: "video", elements: [] }, audio: elements.map((element, i) => ({ id: `a${i}`, name: `A${i}`, type: "audio", elements: [element] })) }, bookmarks: [],
}) as unknown as TScene;
/** Every file is a 1 kHz tone: the voice at 0.2, the boom at 0.05 (12 dB softer), for as long as its file is. */
const tone: ReadSound = async ({ file, start, duration }) => Float32Array.from({ length: Math.round(duration * 16_000) }, (_, i) => (start + i / 16_000 < 60 ? (file === "boom" ? 0.05 : 0.2) * Math.sin((2 * Math.PI * 1000 * i) / 16_000) : 0));
const look = (root: TScene, scenes: TScene[] = [root], read: ReadSound = tone, to = 60) => lostSounds({ root, scenes, media, from: 0, to, fileOf: async (id) => ({ file: id, track: 0 }), read, signal });

test("a short sound that a voice covers is found, with the volume that brings it out (L091)", async () => {
	const lost = await look(scene(sound("talk", "voice", 0, 30), sound("boom", "boom", 4, 1)));
	expect(lost).toHaveLength(1);
	expect(lost[0]).toMatchObject({ at: 4, element: { agentId: "boom" } });
	expect(lost[0].raise).toBe(13);
	expect(lostSoundLines(lost)).toEqual(['The sound "boom" {agentId: "boom"} at 4 s is hardly heard under what plays with it: set params.volume 13, unless it is meant to stay in the background.']);
	// At that volume it is heard, and so it is where nothing plays or the voice is turned down.
	expect(await look(scene(sound("talk", "voice", 0, 30), sound("boom", "boom", 4, 1, { volume: 13 })))).toEqual([]);
	expect(await look(scene(sound("talk", "voice", 0, 3), sound("boom", "boom", 4, 1)))).toEqual([]);
	expect(await look(scene(sound("talk", "voice", 0, 30, { volume: -13 }), sound("boom", "boom", 4, 1)))).toEqual([]);
	expect(await look(scene(sound("talk", "voice", 0, 30, { muted: true }), sound("boom", "boom", 4, 1)))).toEqual([]);
});

test("a deep sound comes through a voice that is louder as a whole", async () => {
	const read: ReadSound = async ({ file, duration }) => Float32Array.from({ length: Math.round(duration * 16_000) }, (_, i) => (file === "boom" ? 0.05 : 0.2) * Math.sin((2 * Math.PI * (file === "boom" ? 100 : 1000) * i) / 16_000));
	expect(await look(scene(sound("talk", "voice", 0, 30), sound("boom", "boom", 4, 1)), undefined, read)).toEqual([]);
});

test("a piece of a long recording is no short sound, and only the asked part is listened to", async () => {
	const read: string[] = [], counted: ReadSound = (input, stop) => { read.push(input.file); return tone(input, stop); };
	expect(await look(scene(sound("talk", "voice", 0, 30), sound("piece", "stream", 4, 1, { volume: -40 })), undefined, counted)).toEqual([]);
	expect(await look(scene(sound("talk", "voice", 0, 30), sound("boom", "boom", 14, 1)), undefined, counted, 10)).toEqual([]);
	expect(read).toEqual([]);
});

test("a sound inside a compound clip is named by its own id, and one that cannot be made loud enough says so", async () => {
	const inside = { ...scene(sound("boom", "boom", 1, 1, { volume: 15 }, { agentId: undefined })), id: "nested", isMain: false } as TScene;
	const root = scene(sound("talk", "voice", 0, 30));
	const compound = { id: "group", type: "compound", sceneId: "nested", name: "Group", startTime: ticks(5), duration: ticks(3), trimStart: 0, trimEnd: 0, params: { volume: -25 } } as unknown as TimelineElement;
	(root.tracks.overlay as unknown[]).push({ id: "o", name: "O", type: "video", elements: [compound] });
	const lost = await look(root, [root, inside as TScene]);
	expect(lost).toHaveLength(1);
	expect(lost[0].at).toBeCloseTo(6);
	expect(lostSoundLines(lost)[0]).toContain('{id: "boom"} at 6 s is hardly heard under what plays with it: lower what plays with it there by 23 dB');
});

test("a file that cannot be read is left out, and many lines end in a count", async () => {
	expect(await look(scene(sound("talk", "voice", 0, 30), sound("boom", "boom", 4, 1)), undefined, async () => { throw new Error("damaged"); })).toEqual([]);
	const many = await look(scene(sound("talk", "voice", 0, 30), ...Array.from({ length: 9 }, (_, i) => sound(`b${i}`, "boom", i * 3, 1))));
	const lines = lostSoundLines(many);
	expect(lines).toHaveLength(6);
	expect(lines.at(-1)).toBe("4 more sounds are covered like that, the next at 15 s.");
});
