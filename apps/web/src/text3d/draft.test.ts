import { expect, test } from "bun:test";
import type { SceneTracks, TimelineElement, TScene } from "@/timeline";

const start = (): TScene[] => [{
	id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, overlay: [], audio: [] } as unknown as SceneTracks,
} as TScene];
async function draft(scenes: TScene[], ...ops: object[]) {
	const { computeAgentDraft } = await import("@/agent/draft");
	const { results, scenes: next } = computeAgentDraft({
		scenes, rootSceneId: "main", ops: ops as never, mediaFor: () => undefined as never, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false,
	});
	return { results, scenes: next, clip: next[0].tracks.overlay.flatMap((track) => track.elements as TimelineElement[]).find((e) => e.agentId === "judul")! };
}
const title = { op: "add", track: { name: "Titles", type: "text" }, element: {
	agent_id: "judul", name: "Judul", text: "HALO DUNIA", start: 0, duration: 3,
	params: { fontSize: 18, "text3d.enabled": true, "text3d.depth": 40, "text3d.metal": 100, cameraOrbit: 25 },
	keyframes: [{ path: "rotationY", time: 0, value: -60 }, { path: "rotationY", time: 1, value: 0, easing: "out-back" }, { path: "part.letter_2.positionY", time: 0, value: 80 }, { path: "part.letter_2.positionY", time: 0.5, value: 0 }],
} };

test("an agent adds a title in 3D with its look, and keyframes it and one of its letters", async () => {
	const { results, clip } = await draft(start(), title);
	expect(results[0]).toMatchObject({ ok: true });
	expect(clip.params).toMatchObject({ content: "HALO DUNIA", "text3d.enabled": true, "text3d.depth": 40, "text3d.metal": 100, cameraOrbit: 25 });
	expect(Object.keys(clip.animations ?? {}).sort()).toEqual(["part.letter_2.positionY", "rotationY"]);
});

test("new words keep the 3D look and the keyframes", async () => {
	const { scenes } = await draft(start(), title);
	const { results, clip } = await draft(scenes, { op: "set", match: { agentId: "judul" }, params: { content: "HALO SEMUA", "text3d.depth": 60 } });
	expect(results[0]).toMatchObject({ ok: true });
	expect(clip.params).toMatchObject({ content: "HALO SEMUA", "text3d.enabled": true, "text3d.depth": 60 });
	expect(Object.keys(clip.animations ?? {}).sort()).toEqual(["part.letter_2.positionY", "rotationY"]);
});
