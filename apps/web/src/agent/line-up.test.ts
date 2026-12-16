import { afterEach, describe, expect, mock, test } from "bun:test";
import { audio, fixture, getHost, video } from "@/timeline/__tests__/compound-fixtures";
import type { SceneTracks, TimelineElement, TScene } from "@/timeline";
import type { LinedRecording } from "@/multicam/line-up-answer";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { EditorCore } = await import("@/core");
const { computeAgentDraft } = await import("./draft");
const { addedMedia, lineUpsForDraft } = await import("./line-up-prep");
const { applyDraft } = await import("./bridge");
const { storageService } = await import("@/services/storage/service");
const { fieldsMapOf } = await import("./stale");
const { TICKS_PER_SECOND } = await import("@/wasm");

const S = TICKS_PER_SECOND;
const FPS = { numerator: 30, denominator: 1 };
const cleanups: (() => void)[] = [];
afterEach(() => {
	for (const cleanup of cleanups.splice(0).reverse()) cleanup();
	EditorCore.reset();
});

/** A root timeline with two cameras, one after the other on Main, and a microphone. */
function scenes(change: Partial<Record<"cam-1" | "cam-2" | "mic", Partial<TimelineElement>>> = {}): TScene[] {
	const list = fixture();
	const clip = (element: TimelineElement) => ({ ...element, agentId: element.id, ...change[element.id as "mic"] }) as TimelineElement;
	const host = getHost(list);
	host.tracks = {
		overlay: [], main: { ...host.tracks.main, elements: [clip(video("cam-1", 0, 60)), clip(video("cam-2", 60, 50))] },
		audio: [{ ...host.tracks.audio[0], id: "t-mic", elements: [clip(audio("mic", 1, 70))] }],
	} as SceneTracks;
	return list;
}
const MATCH = [{ agentId: "cam-1" }, { agentId: "cam-2" }, { agentId: "mic" }];
/** The microphone started first, the first camera 2 s and the second 6.5 s after it. */
const FOUND: LinedRecording[] = [{ id: "media-mic", group: 0, at: 0 }, { id: "media-cam-1", group: 0, at: 2, drift: 0.001, agreement: 1 }, { id: "media-cam-2", group: 0, at: 6.5, drift: 0.05, agreement: 0.97 }];
const run = (list: TScene[], op: Record<string, unknown>, found: LinedRecording[] | string | undefined = FOUND, more: Partial<Parameters<typeof computeAgentDraft>[0]> & { first?: object[] } = {}) => {
	const { first = [], ...options } = more;
	return computeAgentDraft({ scenes: list, rootSceneId: "main", ops: [...first, { op: "line-up", ...op }] as never, mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: FPS, ripple: false, lineUpOf: () => found, ...options });
};
const starts = (list: TScene[]) => Object.fromEntries([...getHost(list).tracks.overlay, getHost(list).tracks.main, ...getHost(list).tracks.audio].flatMap(({ elements }) =>
	elements.map((element) => [element.agentId ?? element.id, [element.startTime / S, element.trimStart / S]])));

describe("the line-up op", () => {
	test("moves the recordings to where their sound matches and says by how much", () => {
		const list = scenes();
		const out = run(list, { match: MATCH });
		expect(out.results[0]).toMatchObject({ ok: true, stays: "cam-1", clips: [{ agentId: "cam-2", by: -55.5, drift: 0.05, confidence: 0.97 }, { agentId: "mic", by: -3, trimmed: true }] });
		// The microphone had run for 2 s when the first camera started.
		expect(starts(out.scenes)).toEqual({ "cam-1": [0, 0], "cam-2": [4.5, 0], mic: [0, 2] });
		expect(getHost(out.scenes).tracks.main.elements).toHaveLength(1);
		// Sent again, nothing is left to move.
		expect(run(out.scenes, { match: MATCH }).results[0]).toMatchObject({ ok: true, clips: [{ agentId: "cam-2", by: 0 }, { agentId: "mic", by: 0 }] });
	});

	test("with move: false it only says where they belong", () => {
		const list = scenes();
		const out = run(list, { match: MATCH, move: false });
		expect(out.results[0]).toMatchObject({ ok: true, clips: [{ agentId: "cam-2", by: -55.5 }, { agentId: "mic", by: -3 }] });
		expect(starts(out.scenes)).toEqual(starts(list));
	});

	test("one that matches none clearly stays and is named, a locked one is what the others go to", () => {
		const alone = FOUND.map((one) => (one.id === "media-mic" ? { ...one, group: 1 } : one));
		expect(run(scenes(), { match: MATCH }, alone).results[0].clips).toEqual([{ agentId: "cam-2", by: -55.5, drift: 0.05, confidence: 0.97 }, { agentId: "mic", by: 0, why: "weak" }]);
		const out = run(scenes({ mic: { locked: true } }), { match: [MATCH[1], MATCH[2]] });
		expect(out.results[0]).toMatchObject({ stays: "mic", clips: [{ agentId: "cam-2", by: -52.5 }] });
	});

	test("where the person put a clip stays with onConflict keep, unless the op takes it", () => {
		const list = scenes({ mic: { humanFields: ["start"] } });
		expect(run(list, { match: MATCH }, FOUND, { onConflict: "keep" }).results[0].clips).toEqual([{ agentId: "cam-2", by: -55.5, drift: 0.05, confidence: 0.97 }, { agentId: "mic", by: 0, why: "kept" }]);
		expect(run(list, { match: MATCH, take: ["start"] }, FOUND, { onConflict: "keep" }).results[0].clips[1]).toEqual({ agentId: "mic", by: -3, trimmed: true });
	});

	test("clips the same draft adds can be lined up", () => {
		const add = { op: "add", track: { name: "Guest", type: "audio" }, element: { type: "audio", agent_id: "guest", name: "Guest", mediaId: "media-guest", start: 0, duration: 20 } };
		const media = { id: "media-guest", type: "audio", duration: 20, hasAudio: true } as never;
		const out = run(scenes(), { match: [MATCH[0], { agentId: "guest" }] }, [{ id: "media-cam-1", group: 0, at: 0 }, { id: "media-guest", group: 0, at: 8 }], { first: [add], mediaFor: () => media });
		expect(out.results.map(({ ok, error }) => [ok, error])).toEqual([[true, undefined], [true, undefined]]);
		expect(starts(out.scenes).guest).toEqual([8, 0]);
	});

	test("says what is wrong with it", () => {
		const error = (op: Record<string, unknown>, found?: LinedRecording[] | string) => run(scenes(), op, found).results[0].error;
		expect(error({ match: MATCH[0] })).toBe("line-up needs match:[...] with two or more clips");
		expect(error({ match: MATCH, sync: true })).toBe("line-up: unknown field sync");
		expect(error({ match: [MATCH[0], { agentId: "gone" }] })).toContain("item not found");
		expect(error({ match: MATCH }, "the sound could not be compared: no ffmpeg")).toBe("line-up: the sound could not be compared: no ffmpeg");
		expect(error({ match: MATCH }, [])).toBe("line-up needs two recordings with sound that can be compared (cam-1: no-sound, cam-2: no-sound, mic: no-sound)");
	});

	test("a clip moved after the snapshot is stale", () => {
		const now = scenes({ mic: { startTime: (3 * S) as never } });
		expect(run(now, { match: MATCH }, FOUND, { base: fieldsMapOf(scenes()) }).results[0]).toMatchObject({ ok: false, stale: true });
	});
});

test("before the draft, the server compares the media of the named clips, also of those it adds", async () => {
	const ops = [{ op: "add", element: { agent_id: "guest", type: "audio" } }, { op: "line-up", match: [...MATCH, { agentId: "guest" }] }, { op: "line-up", match: [MATCH[0], { agentId: "nobody" }] }] as never[];
	const asked: string[][] = [];
	const where = { ops, scenes: scenes(), rootSceneId: "main", added: addedMedia(ops, () => "media-guest"), hasSound: (id: string) => id !== "media-cam-2" };
	const answers = await lineUpsForDraft({ ...where, compare: async (ids) => { asked.push(ids); return FOUND; } });
	expect(asked).toEqual([["media-cam-1", "media-mic", "media-guest"]]);
	expect([answers.get(ops[1]), answers.get(ops[2])]).toEqual([FOUND, []]);
	expect((await lineUpsForDraft({ ...where, compare: async () => { throw new Error("no ffmpeg"); } })).get(ops[1])).toBe("the sound could not be compared: no ffmpeg");
});

test("a line-up draft in the editor is one Undo step", async () => {
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const list = scenes();
	editor.project.setActiveProject({ project: {
		metadata: { id: "p", name: "p", createdAt: new Date(0), updatedAt: new Date(0) }, scenes: list, currentSceneId: "main",
		settings: { fps: FPS, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000" } },
	} as never });
	editor.scenes.setScenes({ scenes: list, activeSceneId: "main" });
	const applied: any[] = [];
	const asked: unknown[] = [];
	const realFetch = globalThis.fetch;
	globalThis.fetch = (async (url: string, init?: { body?: string }) => {
		if (String(url) === "/api/agent/applied") applied.push(JSON.parse(init?.body ?? "{}"));
		if (String(url) !== "/api/agent/line-up") return new Response("{}");
		asked.push(JSON.parse(init?.body ?? "{}"));
		return Response.json({ recordings: FOUND });
	}) as typeof fetch;
	(storageService as any).saveProject = async () => {};
	cleanups.push(() => { globalThis.fetch = realFetch; delete (storageService as any).saveProject; });

	const before = starts(editor.scenes.getScenes());
	// Only measured: no Undo step, and the result says so.
	await applyDraft({ schema: "opencut-agent-draft-1", rev: "measure", ops: [{ op: "line-up", match: MATCH, move: false }] } as never);
	expect(applied.at(-1)).toMatchObject({ applied: true, timelineChanged: false, results: [{ ok: true, stays: "cam-1" }] });
	expect(editor.command.getUndoLabel()).toBeNull();
	asked.length = 0;
	await applyDraft({ schema: "opencut-agent-draft-1", rev: "line-up", ops: [{ op: "line-up", match: MATCH }] } as never);
	expect(asked).toEqual([{ projectId: "p", media: ["media-cam-1", "media-cam-2", "media-mic"] }]);
	expect(applied.at(-1)).toMatchObject({ applied: true, results: [{ ok: true, stays: "cam-1" }] });
	expect(applied.at(-1)).not.toHaveProperty("timelineChanged");
	expect(starts(editor.scenes.getScenes())).toEqual({ "cam-1": [0, 0], "cam-2": [4.5, 0], mic: [0, 2] });
	editor.command.undo();
	expect(starts(editor.scenes.getScenes())).toEqual(before);
});
