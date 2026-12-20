import { describe, expect, mock, spyOn, test } from "bun:test";
import { elementsById, poseAt } from "@/attach/follow";
import { lostStretches } from "@/attach/point-path";
import * as frameReading from "@/reframe/read-frames";
import { grownThen, middleThen, turningFilm } from "@/reframe/__tests__/turning-film";
import type { GraySource } from "@/reframe/track-through";
import type { TScene } from "@/timeline";
import { fixture, scene, t, text, video } from "@/timeline/__tests__/compound-fixtures";
import type { DraftOp } from "./draft";
import { pointForDraft, type FollowPointOp, type PointSeen } from "./point-follow-prep";
import { SnapshotHistory } from "./stale";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { computeAgentDraft } = await import("./draft");
const { applyDraft } = await import("./bridge");
const { storageService } = await import("@/services/storage/service");

const FPS = { numerator: 30, denominator: 1 };
const MEDIA = { width: 320, height: 180 };
/** A film of a speckled square that goes right by 40 pixels a second; gone between `from` and `to` seconds. */
const speckle = (x: number, y: number) => { const n = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return (n - Math.floor(n)) * 200 + 30; };
const film = ([from, to] = [9, 9]): GraySource => ({
	async *frames(times) {
		for (const time of times) {
			const data = new Uint8Array(MEDIA.width * MEDIA.height).fill(90), left = 60 + 40 * time;
			if (time < from || time >= to) for (let y = 70; y < 110; y++) for (let x = Math.ceil(left); x < left + 40; x++) {
				const [u, v] = [(x - left) / 5, (y - 70) / 5], [i, j] = [Math.floor(u), Math.floor(v)], [a, b] = [u - i, v - j];
				data[y * MEDIA.width + x] = (speckle(i, j) * (1 - a) + speckle(i + 1, j) * a) * (1 - b) + (speckle(i, j + 1) * (1 - a) + speckle(i + 1, j + 1) * a) * b;
			}
			yield { time, ...MEDIA, data };
		}
	},
	close() {},
});
const middle = (seconds: number) => ({ x: (60 + 40 * seconds + 20) / 320, y: 0.5 });
/** The middle of the square on the canvas (pixels from its centre), for a film that fills it. */
const centre = (seconds: number) => (middle(seconds).x - 0.5) * 1920;

/** A title from 1 to 3 s over a film of 4 s. */
const project = (): TScene[] => {
	const scenes = [scene("main", { ...fixture()[0].tracks, overlay: [
		{ id: "t-text", name: "Text", type: "text", hidden: false, elements: [{ ...text("title", 1, 2), agentId: "title", params: { content: "title", "transform.positionX": 100 } }] },
		{ id: "t-film", name: "Film", type: "video", muted: false, hidden: false, elements: [{ ...video("film", 0, 4), agentId: "film" }] },
	] } as never)];
	scenes[0].tracks.main = { ...scenes[0].tracks.main, elements: [] };
	return scenes;
};
const OP: FollowPointOp = { op: "follow-point", match: { agentId: "title" }, video: { agentId: "film" }, point: middle(1) };

/** A draft as the editor and the server run it: each point followed first, then the ops. */
async function draft(scenes: TScene[], ops: DraftOp[], { source = film(), base, now }: { source?: GraySource | null; base?: TScene[]; now?: TScene[] } = {}) {
	const points = new Map<DraftOp, PointSeen | string>();
	for (const [i, op] of ops.entries()) {
		if (op.op !== "follow-point") continue;
		const seen = await pointForDraft({ op, earlier: ops.slice(0, i), scenes, rootSceneId: "main", fps: FPS, canvas: { width: 1920, height: 1080 }, sizeOf: () => MEDIA, open: async () => source });
		if (seen !== undefined) points.set(op, seen);
	}
	const history = new SnapshotHistory();
	if (base) history.record("then", base);
	return computeAgentDraft({
		scenes: now ?? scenes, rootSceneId: "main", ops, mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: FPS, ripple: false,
		pointOf: (op) => points.get(op), ...(base && { base: history.get("then") }),
	});
}
const clip = (scenes: TScene[], agentId = "title") => [...elementsById(scenes[0].tracks).values()].find((element) => element.agentId === agentId)!;
const xAt = (scenes: TScene[], seconds: number, agentId = "title") => poseAt(clip(scenes, agentId), scenes[0].tracks, t(seconds), false).x;

describe("the follow-point op", () => {
	test("a clip goes with the point, as far from it as it is at the first moment, or by an offset", async () => {
		const out = await draft(project(), [OP]);
		expect(out.results[0]).toMatchObject({ ok: true, follow: { range: [1, 3], lost: [], lostShare: 0 } });
		expect(out.results[0].follow.keys).toBeLessThan(6);
		for (const seconds of [1, 2, 2.9]) expect(Math.abs(xAt(out.scenes, seconds) - (100 + 240 * (seconds - 1)))).toBeLessThan(3);

		const beside = await draft(project(), [{ ...OP, at: 2, point: middle(2), offset: { x: 0, y: -120 } }]);
		expect(beside.results[0]).toMatchObject({ ok: true });
		for (const seconds of [1, 2, 2.9]) expect(Math.abs(xAt(beside.scenes, seconds) - centre(seconds))).toBeLessThan(3);
		expect(poseAt(clip(beside.scenes), beside.scenes[0].tracks, t(2), false).y).toBeCloseTo(-120, 0);
		expect(clip(beside.scenes).attachedTo?.offset).toEqual({ x: 0, y: -120 });
	});

	test("a title made in the same draft follows too", async () => {
		const out = await draft(project(), [
			{ op: "add", track: { name: "Labels", type: "text" }, element: { agent_id: "label", name: "Label", text: "Her", start: 0.5, duration: 3 } } as never,
			{ ...OP, match: { agentId: "label" }, at: 2, point: middle(2), offset: { x: 50, y: 0 } },
		]);
		expect(out.results).toMatchObject([{ ok: true }, { ok: true, follow: { range: [0.5, 3.5], lost: [] } }]);
		for (const seconds of [0.5, 2, 3.4]) expect(Math.abs(xAt(out.scenes, seconds, "label") - centre(seconds) - 50)).toBeLessThan(3);
	});

	test("says where the point was lost, and goes on from there with `from`", async () => {
		const lost = await draft(project(), [OP], { source: film([2, 9]) });
		const [[from, to]] = lost.results[0].follow.lost;
		expect([Math.abs(from - 2) < 0.05, Math.abs(to - 3) < 0.05]).toEqual([true, true]);
		expect(lostStretches(clip(lost.scenes))).toHaveLength(1);
		const again = await draft(lost.scenes, [{ ...OP, from, at: 2.5, point: middle(2.5) }]);
		expect(again.results[0]).toMatchObject({ ok: true, follow: { lost: [], range: [from, 3] } });
		expect(lostStretches(clip(again.scenes))).toEqual([]);
		for (const seconds of [1, 1.5, 2.5, 2.9]) expect(Math.abs(xAt(again.scenes, seconds) - (100 + 240 * (seconds - 1)))).toBeLessThan(4);
		// Not for one that does not follow yet.
		expect((await draft(project(), [{ ...OP, from: 2, point: middle(2) }])).results[0].error).toContain("leave it out to start anew");
	});

	test("it also grows and turns with the thing, and goes on so with `from`", async () => {
		const op = { ...OP, at: 2, point: middleThen(2), size: true, turn: true };
		const lost = await draft(project(), [op], { source: turningFilm([2.4, 9]) });
		const { follow } = lost.results[0];
		expect([Math.abs(follow.size[0] - grownThen(1).scale) < 0.02, Math.abs(follow.turn[0] + 18) < 1.5]).toEqual([true, true]);
		const from = follow.lost[0][0];
		const again = await draft(lost.scenes, [{ ...OP, from, at: 2.7, point: middleThen(2.7) }], { source: turningFilm() });
		expect(again.results[0]).toMatchObject({ ok: true, follow: { lost: [] } });
		for (const seconds of [1, 2, 2.5, 2.9]) {
			const pose = poseAt(clip(again.scenes), again.scenes[0].tracks, t(seconds), false);
			expect(Math.abs(pose.scaleX / grownThen(seconds).scale - 1)).toBeLessThan(0.025);
			expect(Math.abs(pose.rotate - grownThen(seconds).turn)).toBeLessThan(1.5);
		}
		const why = async (op: object) => (await draft(lost.scenes, [{ ...OP, ...op } as never], { source: turningFilm() })).results[0].error;
		expect(await why({ size: "yes" })).toBe("follow-point: size must be true or false");
		expect(await why({ turn: true, from })).toBe("follow-point: turn cannot go with from: the clip goes on as it did");
	});

	test("the video can be locked, the clip cannot", async () => {
		const scenes = project();
		(scenes[0].tracks.overlay[1] as { locked?: boolean }).locked = true;
		expect((await draft(scenes, [OP])).results[0]).toMatchObject({ ok: true });
		(scenes[0].tracks.overlay[0] as { locked?: boolean }).locked = true;
		expect((await draft(scenes, [OP])).results[0].error).toStartWith("locked:");
	});

	test("says what is wrong, and changes nothing then", async () => {
		const scenes = project();
		const why = async (op: Partial<Record<keyof FollowPointOp, unknown>>, source: GraySource | null = film(), before: DraftOp[] = []) => {
			const out = await draft(scenes, [...before, { ...OP, ...op } as never], { source });
			if (!before.length) expect(out.scenes).toBe(scenes);
			return out.results.at(-1).error as string;
		};
		expect(await why({ point: { x: 200, y: 90 } })).toBe("follow-point: point must be {x, y} in fractions of the video's picture, from its top left");
		expect(await why({ at: 3.5 })).toBe("follow-point: at must be root timeline seconds at which both clips are there, from 1 to 3");
		expect(await why({ offset: { x: 5 } })).toContain("offset must be {x, y} in canvas pixels");
		expect(await why({ offset: { x: 5, y: 5 }, from: 1.5 })).toContain("offset cannot go with from");
		expect(await why({ at: 1.2, from: 2 })).toContain("at cannot be before from");
		expect(await why({ point: { x: 0.02, y: 0.05 } })).toContain("too little detail at point to follow");
		expect(await why({}, null)).toBe("follow-point: the video's file is not there");
		expect(await why({ video: { agentId: "title" } })).toBe("follow-point: `video` must name a video clip");
		expect(await why({ video: { agentId: "nobody" } })).toContain("follow-point: video: ");
		expect(await why({ match: { agentId: "film" } })).toContain("it would follow itself");
		expect(await why({}, { async *frames() { throw new Error("decoder closed"); }, close() {} })).toBe("follow-point: the video's frames could not be read: decoder closed");
		// The frames were read for the video as it was before the draft.
		expect(await why({}, film(), [{ op: "set", match: { agentId: "film" }, start: 0.5 } as never])).toContain("this draft moved, cut or retimed the video");
	});

	test("stale when the person moved the clip or the video since the snapshot", async () => {
		const then = project(), moved = project();
		clip(moved).params = { ...clip(moved).params, "transform.positionX": 300 };
		expect((await draft(moved, [OP], { base: then })).results[0]).toMatchObject({ ok: false, stale: true });
		const later = project();
		Object.assign(clip(later, "film"), { trimStart: t(0.5) });
		expect((await draft(later, [OP], { base: then })).results[0]).toMatchObject({ ok: false, stale: true });
		expect((await draft(project(), [OP], { base: then })).results[0]).toMatchObject({ ok: true });
	});

	test("an open editor reads the frames itself, and one Undo takes the draft back", async () => {
		const editor = EditorCore.getInstance(), scenes = project();
		editor.save.stop();
		editor.project.setActiveProject({ project: {
			metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes, currentSceneId: "main",
			settings: { fps: FPS, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
		} as never });
		editor.scenes.setScenes({ scenes, activeSceneId: "main" });
		const { mediaId } = clip(scenes, "film") as unknown as { mediaId: string };
		editor.media.setAssets({ assets: [{ id: mediaId, name: "Film", type: "video", ...MEDIA, file: new File(["v"], "v.mp4") }] });
		const reading = spyOn(frameReading, "openGray").mockImplementation(async () => film());
		const applied: Record<string, unknown>[] = [], realFetch = globalThis.fetch;
		globalThis.fetch = (async (url: string, init?: { body?: string }) => {
			if (String(url) === "/api/agent/applied") applied.push(JSON.parse(init?.body ?? "{}"));
			return new Response("{}");
		}) as typeof fetch;
		Object.assign(storageService, { saveProject: async () => {} });
		try {
			const before = editor.scenes.getActiveScene().tracks;
			await applyDraft({ schema: "opencut-agent-draft-1", rev: "point", ops: [OP] } as never);
			expect(applied.at(-1)).toMatchObject({ applied: true, results: [{ ok: true, follow: { range: [1, 3], lost: [] } }] });
			expect(reading).toHaveBeenCalledTimes(1);
			expect(Math.abs(xAt(editor.scenes.getScenes(), 2) - 340)).toBeLessThan(3);
			editor.command.undo();
			expect(editor.scenes.getActiveScene().tracks).toEqual(before);
		} finally {
			reading.mockRestore();
			globalThis.fetch = realFetch;
			delete (storageService as { saveProject?: unknown }).saveProject;
			EditorCore.reset();
		}
	});
});
