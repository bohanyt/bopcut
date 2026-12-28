import { expect, test } from "bun:test";
import type { TScene, TextElement, TimelineElement } from "@/timeline";
import { audio, scene, t, video } from "@/timeline/__tests__/compound-fixtures";
import { heldFrom, heldShort, heldText } from "@/rendering/held";
import { assetFailureReport } from "./asset-failures";
import { clipsNamed, shortDraftResult, shortStatus } from "./short-answers";
import { buildSceneSnapshot } from "./snapshot";

/** A 10-minute talk cut into 134 pieces, a caption every 2 s on its words, music, and a title the person moved. */
function tenMinutes(): TScene[] {
	const pieces = Array.from({ length: 134 }, (_, i) => ({ ...video(`p${i}`, i * 4.4, 4.3), agentId: `talk-${i + 1}`, mediaId: "rec", trimStart: t(i * 5) }) as TimelineElement);
	const captions = Array.from({ length: 300 }, (_, i) => ({
		id: `c${i}`, type: "text", name: `cap-${i + 1}`, agentId: `cap-${i + 1}`, startTime: t(i * 2), duration: t(1.9), trimStart: t(0), trimEnd: t(0),
		params: { content: `words of caption ${i + 1}`, fontSize: 5, color: "#ffffff", "transform.positionY": 700 },
		caption: { words: [{ text: "words", start: 0, end: 0.5 }] }, captionOf: "p0",
	}) as unknown as TextElement);
	const title = { id: "title", type: "text", name: "Title", agentId: "title", startTime: t(0), duration: t(3), trimStart: t(0), trimEnd: t(0), params: { content: "Nobody saw it coming", fontSize: 10 }, humanFields: ["start"] } as unknown as TextElement;
	return [scene("main", {
		overlay: [
			{ id: "t-title", name: "Titles", type: "text", hidden: false, elements: [title] },
			{ id: "t-cap", name: "Captions", type: "text", hidden: false, elements: captions },
		],
		main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: pieces },
		audio: [{ id: "t-music", name: "Music", type: "audio", muted: false, elements: [{ ...audio("song", 0, 600, -18), agentId: "bed", mediaId: "song" }] }],
	} as never)];
}

const snapshotOf = (scenes: TScene[]) => {
	const view = buildSceneSnapshot({ scenes, rootSceneId: "main", mediaName: new Map([["rec", "talk.mp4"], ["song", "calm.mp3"]]) });
	return { projectId: "demo", projectName: "Talk", ready: true, syncedAt: "2026-12-21T01:00:00.000Z", canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, notes: [{ id: "n1", resolved: false }], tracks: view.tracks, compounds: view.compounds, selection: null };
};

test("a 10-minute captioned timeline is under 8 KB: one line per clip, alike ones folded, defaults left out", () => {
	const snapshot = snapshotOf(tenMinutes());
	expect(JSON.stringify(snapshot).length).toBeGreaterThan(200_000);
	const short = shortStatus(snapshot);
	expect(short.length).toBeLessThan(8 * 1024);
	const lines = short.split("\n");
	expect(lines[0]).toBe('"Talk" (demo) · 1080x1920 · 30 fps · 600 s');
	expect(lines[1]).toBe("basedOn 2026-12-21T01:00:00.000Z · 1 open note (get_notes)");
	expect(lines).toContain('- title text 0–3 s · "Nobody saw it coming" · fontSize=10 · the person set start');
	expect(lines).toContain('- 300 captions 0–599.9 s (cap-1 … cap-300) · of p0 · fontSize=5 · transform.positionY=700');
	expect(lines).toContain('- 134 pieces of "talk.mp4" 0–589.5 s (talk-1 … talk-134)');
	expect(lines).toContain('- bed audio 0–600 s · "calm.mp3" · volume=-18');
	// A part: only its clips, one by one.
	const part = shortStatus(snapshot, { from: 10, to: 14 });
	expect(part).toContain("Only clips in 10–14 s.");
	expect(part).toContain('- talk-3 video 8.8–13.1 s · "talk.mp4" from 10 s');
	expect(part).toContain('- cap-6 text 10–11.9 s · "words of caption 6" · caption of p0 · fontSize=5 · transform.positionY=700');
	expect(part).not.toContain("talk-5 ");
	// One clip in full, as the snapshot has it.
	expect(clipsNamed(snapshot, ["title", "nope"])).toEqual({ found: [snapshot.tracks[0].elements[0]], missing: ["nope"] });
	expect(shortStatus(null)).toContain("open it in the editor");
});

test("a hand-held movement is one short part of its clip's line, not its numbers", () => {
	const curve = heldText({ ...heldFrom(20, Array.from({ length: 120 }, (_, i) => ({ turn: Math.sin((Math.PI * i) / 60), up: 0, roll: 0, near: 0 }))), from: { name: "walk.mp4", at: 0 } });
	const params = { "held.like": "video", "held.curve": curve, "held.strength": 0.8, "held.start": 0 };
	const snapshot = snapshotOf([scene("main", { overlay: [], main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [{ ...video("cam", 0, 4), agentId: "cam", mediaId: "rec", params }] }, audio: [] } as never)]);
	expect(JSON.stringify(snapshot)).not.toContain("h1:20:");
	const line = shortStatus(snapshot).split("\n").find((each) => each.startsWith("- cam"))!;
	expect(line).toEndWith(` · held: ${heldShort(curve)}, strength 0.8`);
	expect(line).not.toContain("held.");
	expect((clipsNamed(snapshot, ["cam"]).found[0] as unknown as { params: object }).params).toEqual({ ...params, "held.curve": heldShort(curve) });
});

test("the result of 134 cuts is under 1 KB: counts, the failed op and its reason; a small draft keeps each result", () => {
	const results = Array.from({ length: 134 }, (_, i) => (i === 7 ? { op: "cut", ok: false, error: "cut: nothing plays there" } : { op: "cut", ok: true, shifted: 12, kept: [{ sceneId: "main", elementId: `e${i}` }] }));
	results[3] = { ...results[3], warnings: ["the cut goes through a word: hello"] } as never;
	const full = { rev: "r1", projectId: "demo", applied: true, saved: true, results, staged: { big: "x".repeat(5000) } };
	expect(JSON.stringify(full).length).toBeGreaterThan(10_000);
	const short = shortDraftResult(full);
	expect(JSON.stringify(short).length).toBeLessThan(1024);
	expect(short).toEqual({
		rev: "r1", projectId: "demo", applied: true, saved: true, ops: 134, ok: 133,
		failed: [{ index: 7, op: "cut", error: "cut: nothing plays there" }],
		warnings: [{ index: 3, op: "cut", warnings: ["the cut goes through a word: hello"] }],
		more: 'Each op\'s result: get_draft_result with detail "full".',
	});
	// A missing file holds back every other op of the draft: said once, not once per op.
	const labels = Array.from({ length: 60 }, (_, i) => ({ op: "add", name: `clip ${i + 1}` }));
	const missing = assetFailureReport(labels, ["barrel: Cannot read asset: props/barrel.glb"]);
	const refused = shortDraftResult({ applied: false, ...missing });
	expect(refused).toMatchObject({ ops: 60, ok: 0, heldBack: 59, failed: [{ index: 0, op: "add", error: "barrel: Cannot read asset: props/barrel.glb" }] });
	expect(JSON.stringify(refused).length).toBeLessThan(700);
	const mix = shortDraftResult({ applied: true, results: [{ op: "mix", ok: true, sceneId: "s2", name: "Short" }] });
	expect(mix).toEqual({ applied: true, ops: 1, ok: 1, made: [{ index: 0, op: "mix", sceneId: "s2" }], results: [{ op: "mix", ok: true, sceneId: "s2", name: "Short" }] });
});
