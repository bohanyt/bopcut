import { describe, expect, mock, test } from "bun:test";
import type { SceneTracks, TextElement, TimelineElement, TScene, VideoElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const video = (id: string, start: number, duration: number) =>
	({ id, agentId: id, type: "video", name: id, mediaId: `m-${id}`, startTime: T(start), duration: T(duration), trimStart: T(1), trimEnd: T(9 - duration), sourceDuration: T(10), isSourceAudioEnabled: false, params: { volume: 0 } }) as unknown as TimelineElement;
const scenes = (audio: TimelineElement[] = []): TScene[] => [{
	id: "main", name: "main", isMain: true, createdAt: new Date(0), updatedAt: new Date(0),
	bookmarks: [{ id: "n1", time: T(1), note: "Shorter?", author: "user", resolved: false }],
	tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [video("A", 0, 2), video("B", 2, 2)] }, overlay: [], audio: [{ id: "t-a", name: "Sound", type: "audio", muted: false, elements: audio }] } as unknown as SceneTracks,
} as unknown as TScene];
const run = (ops: unknown[], audio?: TimelineElement[]) =>
	computeAgentDraft({ scenes: scenes(audio), rootSceneId: "main", ops: ops as never, mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false });
const main = (out: ReturnType<typeof run>) => out.scenes[0].tracks.main.elements as VideoElement[];
const texts = (out: ReturnType<typeof run>) => out.scenes[0].tracks.overlay.flatMap((track): TimelineElement[] => track.elements) as TextElement[];
const track = { name: "Hook", type: "text" };
const hook = { agent_id: "hook", name: "Hook", text: "Hi", start: 0, duration: 2 };

describe("what an op means", () => {
	test("a clip named beside match, or as a plain name, is that clip (L081)", () => {
		for (const op of [{ op: "set", agentId: "B", start: 5 }, { op: "set", agent_id: "B", start: 5 }, { op: "set", id: "B", start: 5 }, { op: "set", match: "B", start: 5 }]) {
			const out = run([op]);
			expect(out.results[0]).toMatchObject({ ok: true });
			expect(main(out)[1].startTime).toBe(T(5));
		}
		expect(run([{ op: "delete" }]).results[0].error).toContain('match: {"agentId": "title"}');
	});

	test("a note named by noteId is that note (L081)", () => {
		expect(run([{ op: "reply-note", noteId: "n1", text: "Done" }]).results[0]).toMatchObject({ ok: true });
	});

	test("an element's fields beside element, or without it, go in it (L082)", () => {
		for (const op of [{ op: "add", track, element: hook, params: { fontSize: 9 }, animate: { in: "fade" } }, { op: "add", track, ...hook, params: { fontSize: 9 }, animate: { in: "fade" } }]) {
			const out = run([op]);
			expect(out.results[0]).toMatchObject({ ok: true });
			expect(texts(out)[0].params).toMatchObject({ content: "Hi", fontSize: 9 });
			expect(Object.keys(texts(out)[0].params).join()).toContain("animation");
		}
	});

	test("a field no op reads fails it: delete with a range names cut, one that is in element already is named (L082)", () => {
		const out = run([{ op: "delete", match: { agentId: "B" }, start: 3, end: 4 }, { op: "add", track, element: hook, start: 1 }, { op: "ungroup", match: { agentId: "B" }, keep: 1 }]);
		expect(out.results.map(({ ok }: { ok: boolean }) => ok)).toEqual([false, false, false]);
		expect(out.results[0].error).toContain("delete: unknown fields start, end (it removes the whole clip; to take out only some seconds, use cut {start, end}");
		expect(out.results[1].error).toContain("start is in element already");
		expect(out.results[2].error).toBe("ungroup: unknown field keep; ungroup takes match");
		expect(main(out)).toHaveLength(2);
	});

	test("a compound takes the presets of an animation, as any clip does (L082)", () => {
		const out = run([{ op: "compound", agent_id: "card", name: "Card", start: 0, duration: 2, animate: { in: "fade" }, overlay: [{ name: "Words", type: "text", elements: [hook] }] }]);
		expect(out.results[0]).toMatchObject({ ok: true });
		const card = out.scenes[0].tracks.overlay.flatMap(({ elements }): TimelineElement[] => elements).find(({ agentId }) => agentId === "card")!;
		expect(Object.keys(card.params).join()).toContain("animation");
	});

	test("a colour without its # is that colour; one that is none, a volume that looks like a share, and scale are told (L083)", () => {
		const out = run([
			{ op: "add", track, element: { ...hook, params: { color: "ffcc00" } } },
			{ op: "set", match: { agentId: "A" }, params: { volume: 0.2, scale: 1.2 } },
			{ op: "set", match: { agentId: "hook" }, params: { color: "sunny" } },
		]);
		expect(run([{ op: "add", track, element: { ...hook, params: { color: "ffcc00" } } }]).results[0].ok).toBe(true);
		expect(texts(run([{ op: "add", track, element: { ...hook, params: { color: "ffcc00" } } }]))[0].params.color).toBe("#ffcc00");
		expect(out.results[1].warnings).toEqual([expect.stringContaining('"volume" is in dB'), expect.stringContaining('use "transform.scaleX" and "transform.scaleY"')]);
		expect(out.results[2].warnings).toEqual([expect.stringContaining('is a colour such as "#ffcc00"')]);
	});

	test("keyframes in the timeline's seconds are told, with the time to send; one at the clip's end is not (L084)", () => {
		const keys = (...times: number[]) => times.map((time, index) => ({ path: "opacity", time, value: index }));
		const out = run([
			{ op: "set", match: { agentId: "B" }, keyframes: keys(2.5, 3) },
			{ op: "add", track, element: { ...hook, start: 4, keyframes: keys(4, 4.4) } },
			{ op: "set", match: { agentId: "A" }, keyframes: keys(0, 2) },
		]);
		expect(out.results[0].warnings).toEqual([expect.stringContaining("2.5 s is after its end (2 s), so it is on its last moment; for second 2.5 of the timeline send time 0.5")]);
		expect(out.results[1].warnings).toContainEqual(expect.stringContaining("for second 4 of the timeline send time 0"));
		expect(out.results[2].warnings).toBeUndefined();
	});

	test("a caption's keyframes keep their easing (L085)", () => {
		const out = run([{ op: "add", track, element: { agent_id: "c", name: "c", start: 0, duration: 2, caption: { text: "one two" }, keyframes: [{ path: "opacity", time: 0, value: 0, easing: "ease-in" }, { path: "opacity", time: 1, value: 1 }] } }]);
		const plain = run([{ op: "add", track, element: { ...hook, keyframes: [{ path: "opacity", time: 0, value: 0, easing: "ease-in" }, { path: "opacity", time: 1, value: 1 }] } }]);
		const curve = (from: ReturnType<typeof run>) => JSON.stringify(texts(from)[0].animations).replace(/"id":"[^"]*"/g, "");
		expect(curve(out)).toBe(curve(plain));
	});

	test("set turns a clip's own sound on and changes nothing else; its sound as a clip of its own is told (L086)", () => {
		const sound = { ...video("A-sound", 0, 2), type: "audio", sourceType: "upload", mediaId: "m-A" } as unknown as TimelineElement;
		const out = run([{ op: "set", match: { agentId: "A" }, sourceAudio: true }]);
		expect(main(out)[0]).toEqual({ ...(video("A", 0, 2) as VideoElement), isSourceAudioEnabled: true });
		expect(out.results[0].warnings).toBeUndefined();
		expect(run([{ op: "set", match: { agentId: "A" }, sourceAudio: true }], [sound]).results[0].warnings).toEqual([expect.stringContaining('(agentId: "A-sound"), so both play now')]);
		expect(run([{ op: "set", match: { agentId: "A-sound" }, sourceAudio: true }], [sound]).results[0].error).toContain("sourceAudio is for video clips; an audio clip has params.volume");
	});

	test("a mix takes a shape, as create_project does (L087)", () => {
		expect(run([{ op: "mix", name: "Short", shape: "tall" }]).results[0]).toMatchObject({ ok: true, canvas: { width: 1080, height: 1920 } });
		expect(run([{ op: "mix", name: "Short", shape: "9:16" }]).results[0].error).toContain("shape is tall, wide, square");
		expect(run([{ op: "mix", name: "Short", aspect: "9:16" }]).results[0].error).toContain("send shape: tall, wide or square");
	});
});
