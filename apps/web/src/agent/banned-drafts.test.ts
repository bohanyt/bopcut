import { afterAll, describe, expect, mock, test } from "bun:test";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SceneTracks, TimelineElement, TScene, VideoElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");
const { bannedMediaOf } = await import("./asset-facts-server");
const { fingerprintFile } = await import("./asset-fingerprint");
const { changeFacts, emptyFacts } = await import("./asset-facts");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const video = (id: string, start: number, duration: number, trimStart: number) => ({
	id, agentId: id, type: "video", mediaId: "m-gun", name: id, startTime: T(start), duration: T(duration), trimStart: T(trimStart), trimEnd: T(0),
	sourceDuration: T(60), params: { "transform.scaleX": 1, "transform.scaleY": 1, opacity: 1 },
}) as VideoElement;
const sceneWith = (main: TimelineElement[]) => ({
	id: "root", name: "Main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: main }, overlay: [], audio: [] } as unknown as SceneTracks,
}) as unknown as TScene;
const gun = { name: "gta6-020.mp4", banned: [{ start: 11, end: 11.5, reason: "gun in hand" }] };
const run = (scene: TScene, ops: unknown[]) => computeAgentDraft({
	scenes: [scene], rootSceneId: "root", ops: ops as never, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false,
	mediaFor: () => ({ id: "m-gun", type: "video", width: 1920, height: 1080, duration: 60 }),
	sizeOf: () => ({ width: 1920, height: 1080 }),
	bannedOf: (id) => (id === "m-gun" ? gun : undefined),
});

describe("drafts and banned spans", () => {
	test("placing or trimming a clip into a banned span fails that op, with the reason; force places it anyway", () => {
		const scene = sceneWith([video("A", 0, 2, 5)]);
		const added = run(scene, [{ op: "add", track: { name: "Main" }, element: { agent_id: "B", name: "B", mediaId: "m-gun", start: 4, duration: 2, trimStart: 10 } }]);
		expect(added.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("banned: B would play 10–12 s of gta6-020.mp4, where 11–11.5 s must not be shown (gun in hand)") });
		const forced = run(scene, [{ op: "add", force: true, track: { name: "Main" }, element: { agent_id: "B", name: "B", mediaId: "m-gun", start: 4, duration: 2, trimStart: 10 } }]);
		expect(forced.results[0]).toMatchObject({ ok: true });
		// Elsewhere in the file is fine.
		expect(run(scene, [{ op: "add", track: { name: "Main" }, element: { agent_id: "C", name: "C", mediaId: "m-gun", start: 4, duration: 2, trimStart: 20 } }]).results[0]).toMatchObject({ ok: true });
		// A trim that reaches into the span fails; the other ops of the draft still apply.
		const trimmed = run(scene, [{ op: "set", match: { agentId: "A" }, trimStart: 10 }, { op: "set", match: { agentId: "A" }, start: 1 }]);
		expect(trimmed.results.map((r) => r.ok)).toEqual([false, true]);
		expect(trimmed.results[0].error).toContain("banned: A would play 10–12 s");
	});

	test("a clip that already plays a banned span is not refused for an unrelated change", () => {
		const scene = sceneWith([video("A", 0, 2, 10.5)]);
		expect(run(scene, [{ op: "set", match: { agentId: "A" }, params: { opacity: 0.5 } }]).results[0]).toMatchObject({ ok: true });
	});

	test("clips inside a new compound clip are checked too", () => {
		const out = run(sceneWith([]), [{ op: "compound", agent_id: "K", name: "K", start: 0, track: { name: "Main" },
			main: [{ agent_id: "inner", name: "inner", mediaId: "m-gun", start: 0, duration: 2, trimStart: 10 }] }]);
		expect(out.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("banned: inner") });
	});

	const dirs: string[] = [];
	afterAll(async () => { for (const dir of dirs) await fs.rm(dir, { recursive: true, force: true }); });

	test("the server finds a project's media by file content; with no banned span it reads no media file", async () => {
		const root = await fs.mkdtemp(path.join(os.tmpdir(), "banned-"));
		dirs.push(root);
		const workspace = path.join(root, "ws"), project = path.join(root, "project");
		await fs.mkdir(path.join(project, "media", "_metadata"), { recursive: true });
		await fs.mkdir(workspace);
		const bytes = new Uint8Array(3 * 1024 * 1024).map((_, i) => (i * 7) % 251);
		for (const [id, data] of [["m1", bytes], ["m2", bytes.slice(0, 1000)]] as const) {
			await fs.writeFile(path.join(project, "media", `${id}.mp4`), data);
			await fs.writeFile(path.join(project, "media", "_metadata", `${id}.json`), JSON.stringify({ id, name: `${id}.mp4`, type: "video", diskFile: `${id}.mp4` }));
		}
		expect(await bannedMediaOf({ workspace, projectId: "p", directory: project })).toEqual({});
		const key = await fingerprintFile(path.join(project, "media", "m1.mp4"));
		const facts = changeFacts(changeFacts(emptyFacts(), key, { ban: { start: 11, end: 11.5, reason: "gun in hand" } }), "fp:other", { addTags: ["x"] });
		await fs.writeFile(path.join(workspace, "asset-facts.json"), JSON.stringify(facts));
		expect(await bannedMediaOf({ workspace, projectId: "p", directory: project })).toEqual({ m1: { name: "m1.mp4", banned: [{ start: 11, end: 11.5, reason: "gun in hand" }] } });
	});
});
