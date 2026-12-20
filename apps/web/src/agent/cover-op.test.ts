import { describe, expect, mock, test } from "bun:test";
import type { MediaAsset } from "@/media/types";
import type { ImageElement, SceneTracks, TextElement, TimelineElement, TScene } from "@/timeline";
import { allTracks, scene, t, video } from "@/timeline/__tests__/compound-fixtures";
import type { CoverOp } from "./cover-prep";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { coverForDraft } = await import("./cover-prep");
const { computeAgentDraft } = await import("./draft");

const canvas = { width: 1080, height: 1920 };
const image = (id: string, start: number, seconds: number) => ({ ...video(id, start, seconds), type: "image" }) as unknown as ImageElement;
const main = { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [{ ...video("cam", 0, 10), trimStart: t(5) }, image("photo", 10, 5)] as TimelineElement[] };
const scenes: TScene[] = [scene("main", { main, overlay: [], audio: [] } as unknown as SceneTracks)];
const assets = [{ id: "media-cam", type: "video", name: "cam.mp4" }, { id: "media-photo", type: "image", name: "photo.png", width: 1600, height: 900 }]
	.map((asset) => ({ ...asset, file: new File(["x"], asset.name) })) as unknown as MediaAsset[];

const person = { size: { width: 1920, height: 1080 }, box: { left: 0.3, top: 0.2, right: 0.6, bottom: 1 } };
const prepare = (op: CoverOp, more: Partial<Parameters<typeof coverForDraft>[0]> = {}) => coverForDraft({
	op, scenes, rootSceneId: "main", canvas, assets,
	saveFrame: async ({ name, seconds }) => ({ mediaId: "frame", name: `${name} ${seconds}`, width: 1920, height: 1080 }),
	cutOut: async ({ name }) => ({ mediaId: "cutout", name: `${name} subject` }),
	readBox: async () => person, ...more,
});
/** The draft as the editor runs it: the covers are prepared first. */
async function run(ops: CoverOp[], more: Partial<Parameters<typeof coverForDraft>[0]> = {}) {
	const covers = new Map(await Promise.all(ops.map(async (op) => [op, await prepare(op, more)] as const)));
	return computeAgentDraft({ scenes, rootSceneId: "main", ops, mediaFor: () => undefined, canvas, fps: { numerator: 30, denominator: 1 }, ripple: false, coverOf: (op) => covers.get(op as CoverOp) });
}
const made = ({ scenes: all, results }: { scenes: TScene[]; results: { sceneId?: string }[] }, index = 0) => all.find(({ id }) => id === results[index].sceneId)!;

describe("the cover op", () => {
	test("makes a scene of the frame, its cut-out subject and the lines, and says which clip is which", async () => {
		const out = await run([{ op: "cover", at: 3, lines: ["he said no", "twice"], name: "Thumb" }]);
		const cover = made(out), [result] = out.results;
		expect(result).toMatchObject({ ok: true, name: "Thumb", canvas, sourceTime: 8 });
		expect(result.noSubject).toBeUndefined();
		expect(cover).toMatchObject({ name: "Thumb", isMain: false, canvasSize: canvas });
		const clips = new Map(allTracks(cover.tracks).flatMap(({ elements }) => elements.map((element) => [element.id, element] as const)));
		expect(clips.size).toBe(4);
		expect(result.clips.lines.map((id: string) => (clips.get(id) as TextElement).params.content)).toEqual(["he said no", "twice"]);
		expect(clips.get(result.clips.picture)).toMatchObject({ type: "image", mediaId: "frame", effects: [{ type: "blur" }, { type: "color-adjust" }] });
		expect(clips.get(result.clips.subject)).toMatchObject({ type: "image", mediaId: "cutout", effects: [{ type: "outline" }] });
		// The timeline it was made from stays as it was, and stays the draft's scene.
		expect(out.scenes[0]).toBe(scenes[0]);
	});

	test("in 16:9, of a picture clip, without text; the next one gets a number", async () => {
		const out = await run([{ op: "cover", at: 12, frame: "16:9", subject: false }, { op: "cover", at: 12, subject: false }]);
		expect(out.results.map(({ name }) => name)).toEqual(["Cover", "Cover 2"]);
		expect(out.results[0]).toMatchObject({ canvas: { width: 1920, height: 1080 }, clips: { lines: [] } });
		expect(out.results[0]).not.toHaveProperty("sourceTime");
		expect(made(out).tracks.main.elements).toMatchObject([{ type: "image", mediaId: "media-photo" }]);
		expect(made(out).tracks.overlay).toEqual([]);
	});

	test("keeps the whole frame and says why when there is no subject", async () => {
		const reason = async (more: Partial<Parameters<typeof coverForDraft>[0]>) => {
			const out = await run([{ op: "cover", at: 3, lines: ["hook"] }], more);
			expect(made(out).tracks.overlay).toHaveLength(1);
			expect(made(out).tracks.main.elements[0]).not.toHaveProperty("effects.0");
			return out.results[0].noSubject;
		};
		expect(await reason({ cutOut: null })).toContain("BOPENCUT_CUTOUT");
		expect(await reason({ readBox: async () => ({ ...person, box: null }) })).toContain("no clear subject");
		expect(await reason({ cutOut: async () => { throw new Error("model missing"); } })).toBe("the subject was not cut out: model missing");
	});

	test("fails alone when it cannot be made, with the reason", async () => {
		const errors = async (op: object, more = {}) => {
			const out = await run([{ op: "cover", at: 3, ...op } as CoverOp], more);
			expect(out.scenes).toHaveLength(1);
			return out.results[0].error;
		};
		expect(await errors({ at: 20 })).toContain("no video or picture shows at 20 s");
		expect(await errors({ at: -1 })).toContain("needs at");
		expect(await errors({ lines: ["a", "b", "c"] })).toContain("one or two texts");
		expect(await errors({ frame: "4:3" })).toContain("16:9");
		expect(await errors({ name: scenes[0].name })).toContain("already named");
		expect(await errors({}, { saveFrame: async () => { throw new Error("no codec"); } })).toBe("cover: the frame could not be read: no codec");
		const unread = computeAgentDraft({ scenes, rootSceneId: "main", ops: [{ op: "cover", at: 3 }], mediaFor: () => undefined, canvas, fps: { numerator: 30, denominator: 1 }, ripple: false });
		expect(unread.results[0].error).toContain("was not read");
	});
});
