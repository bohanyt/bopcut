import { describe, expect, mock, test } from "bun:test";
import type { SceneTracks, TScene, TimelineElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";
import { inspectDraft } from "./draft-check";
import { TRANSITION_TYPES } from "@/timeline/transition-types";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");
const { upsertAgentKeyframe } = await import("./compound-content");
const { clipSpeed } = await import("@/retime");

const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const s = (ticks: number) => Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000;
const video = (id: string, start: number, duration: number, extra: Record<string, unknown> = {}) =>
	({ id, agentId: id, type: "video", name: id, mediaId: `m-${id}`, startTime: T(start), duration: T(duration), trimStart: T(0), trimEnd: T(10 - duration), sourceDuration: T(10), params: {}, ...extra }) as unknown as TimelineElement;
const scenesWith = (main: TimelineElement[], overlay: unknown[] = []): TScene[] => [{
	id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: main }, overlay, audio: [] } as unknown as SceneTracks,
} as TScene];
const run = (scenes: TScene[], ops: unknown[]) =>
	computeAgentDraft({ scenes, rootSceneId: "main", ops: ops as never, mediaFor: () => undefined, canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, ripple: false });
const keys = (element: TimelineElement, path: string) =>
	((element.animations?.[path] as { keys?: { time: number; value: unknown }[] } | undefined)?.keys ?? []).map((k) => [s(k.time), k.value]);
const pair = () => scenesWith([video("A", 0, 2), video("B", 2, 2)]);

describe("transitions", () => {
	for (const type of TRANSITION_TYPES) {
		test(`draft check omits generated ${type} clips and transition motion`, () => {
			const scenes = scenesWith([video("A", 0, 2), video("B", 2, 2), video("A-again", 4, 1, { mediaId: "m-A" })]);
			const out = run(scenes, [{ op: "transition", match: { agentId: "B" }, type }]);
			expect(out.results[0].ok).toBe(true);
			const report = inspectDraft({ root: out.scenes[0], scenes: out.scenes, media: [], from: 0, to: 5, fps: 30,
				canvas: { width: 1080, height: 1920 }, signal: new AbortController().signal });
			expect(report.sources[0]).toMatchObject({ mediaId: "m-A", uses: 2, seconds: 3, shortestGap: 2 });
			expect(report.motion).toEqual([]);
			expect(report.runs).toEqual([]);
		});

		test(`${type} refuses a hidden source track without changing it`, () => {
			const scenes = scenesWith([], [{
				id: "hidden", name: "Hidden footage", type: "video", hidden: true,
				elements: [video("A", 0, 2), video("B", 2, 2)],
			}]);
			const out = run(scenes, [{ op: "transition", match: { agentId: "B" }, type }]);
			expect(out.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("hidden track") });
			expect(out.scenes).toEqual(scenes);
		});
	}

	test("refuses a transition into an individually hidden clip", () => {
		const scenes = scenesWith([video("A", 0, 2), video("B", 2, 2, { hidden: true })]);
		const out = run(scenes, [{ op: "transition", match: { agentId: "B" }, type: "crossfade" }]);
		expect(out.results[0]).toMatchObject({ ok: false, error: expect.stringContaining("hidden clip") });
		expect(out.scenes).toEqual(scenes);
	});

	test("the continuation ignores an individually hidden clip above a visible clip", () => {
		const scenes = scenesWith([video("A", 0, 2), video("H", 1, 1, { hidden: true }), video("B", 2, 2)]);
		const out = run(scenes, [{ op: "transition", match: { agentId: "B" }, type: "crossfade" }]);
		expect(out.results[0]).toMatchObject({ ok: true });
		expect(out.scenes[0].tracks.overlay.at(-1)?.elements[0]).toMatchObject({ mediaId: "m-A" });
	});

	test("flash: a white full-canvas shape that fades in and out across the cut, on a track just above the clip", () => {
		const out = run(pair(), [{ op: "transition", match: { agentId: "B" }, type: "flash", duration: 0.4 }]);
		expect(out.results[0]).toMatchObject({ ok: true, type: "flash", duration: 0.4 });
		const overlay = out.scenes[0].tracks.overlay;
		const track = overlay[overlay.length - 1]; // the overlay right above the main track
		expect(track.name).toBe("Transition flashes");
		const flash = track.elements[0];
		expect([s(flash.startTime), s(flash.duration)]).toEqual([1.8, 0.4]);
		expect(flash.params.fill).toBe("#ffffff");
		expect(flash.agentId).toBe("B~flash");
		expect(keys(flash, "opacity")).toEqual([[0, 0], [0.2, 1], [0.4, 0]]);
	});

	test("flash and dip of an odd number of frames stay on whole frames, also at the start of the timeline", () => {
		const frame = TICKS_PER_SECOND / 30;
		for (const type of ["flash", "dip"] as const) {
			// The default half second is 15 frames at 30 fps.
			const out = run(pair(), [{ op: "transition", match: { agentId: "B" }, type }]);
			expect(out.results[0]).toMatchObject({ ok: true, duration: 0.5 });
			const shape = out.scenes[0].tracks.overlay.at(-1)!.elements[0];
			expect([shape.startTime / frame, shape.duration / frame]).toEqual([52, 15]);
			expect(keys(shape, "opacity")).toEqual([[0, 0], [s(8 * frame), 1], [0.5, 0]]);
		}
		const first = run(scenesWith([video("B", 0, 2)]), [{ op: "transition", match: { agentId: "B" }, type: "flash" }]);
		const shape = first.scenes[0].tracks.overlay.at(-1)!.elements[0];
		expect([shape.startTime, shape.duration / frame]).toEqual([0, 7]);
		expect(keys(shape, "opacity")).toEqual([[0, 1], [s(7 * frame), 0]]);
	});

	test("dip is black by default; colours are checked", () => {
		const out = run(pair(), [{ op: "transition", match: { agentId: "B" }, type: "dip" }]);
		expect(out.scenes[0].tracks.overlay.at(-1)!.elements[0].params.fill).toBe("#000000");
		expect(run(pair(), [{ op: "transition", match: { agentId: "B" }, type: "flash", color: "red" }]).results[0]).toMatchObject({ ok: false });
	});

	test("crossfade: the end of the clip before continues above the next one and fades out", () => {
		const out = run(pair(), [{ op: "transition", match: { agentId: "B" }, type: "crossfade", duration: 0.5 }]);
		expect(out.results[0]).toMatchObject({ ok: true, type: "crossfade", duration: 0.5 });
		const track = out.scenes[0].tracks.overlay.at(-1)!;
		expect([track.name, track.type]).toEqual(["Transitions", "video"]);
		const tail = track.elements[0] as TimelineElement & { isSourceAudioEnabled?: boolean };
		expect([s(tail.startTime), s(tail.duration), s(tail.trimStart)]).toEqual([2, 0.5, 2]);
		// The clip before plays its sound, so it plays on under the next clip and fades out.
		expect(tail.isSourceAudioEnabled).toBe(true);
		expect(tail.params.fadeOut).toBe(0.5);
		expect((track as { muted?: boolean }).muted).toBe(false);
		expect(keys(tail, "opacity")).toEqual([[0, 1], [0.5, 0]]);
		// The clips themselves are unchanged.
		expect(out.scenes[0].tracks.main.elements.map((e) => [e.id, s(e.startTime), s(e.duration)])).toEqual([["A", 0, 2], ["B", 2, 2]]);
	});

	test("the continuation stays silent when the clip before plays no sound of its own", () => {
		const silent = [
			video("A", 0, 2, { isSourceAudioEnabled: false }),
			video("A", 0, 2, { params: { muted: true } }),
			video("A", 0, 2, { params: { fadeOut: 0.5 } }),
		];
		for (const before of silent) {
			for (const type of ["crossfade", "slide-left"] as const) {
				const out = run(scenesWith([before, video("B", 2, 2)]), [{ op: "transition", match: { agentId: "B" }, type, duration: 0.5 }]);
				const track = out.scenes[0].tracks.overlay.at(-1)! as { muted?: boolean; elements: TimelineElement[] };
				const tail = track.elements[0] as TimelineElement & { isSourceAudioEnabled?: boolean };
				expect([tail.isSourceAudioEnabled, tail.params.fadeOut, track.muted]).toEqual([false, 0, true]);
			}
		}
		// A muted track: its clips make no sound either.
		const muted = scenesWith([], [{ id: "t-v", name: "Footage", type: "video", hidden: false, muted: true, elements: [video("A", 0, 2), video("B", 2, 2)] }]);
		const out = run(muted, [{ op: "transition", match: { agentId: "B" }, type: "crossfade" }]);
		expect((out.scenes[0].tracks.overlay[0].elements[0] as { isSourceAudioEnabled?: boolean }).isSourceAudioEnabled).toBe(false);
	});

	test("a sounding continuation starts at the volume the clip ended with, on its own unmuted track", () => {
		let ramp = video("A", 0, 2, { params: { volume: -3 } });
		ramp = upsertAgentKeyframe(ramp, { propertyPath: "volume", time: 0, value: 0 }, { strict: true });
		ramp = upsertAgentKeyframe(ramp, { propertyPath: "volume", time: 2, value: -12 }, { strict: true });
		const withSilentTrack = scenesWith([ramp, video("B", 2, 2)], [{ id: "t-tr", name: "Transitions", type: "video", hidden: false, muted: true, elements: [] }]);
		const out = run(withSilentTrack, [{ op: "transition", match: { agentId: "B" }, type: "crossfade", duration: 0.5 }]);
		const overlay = out.scenes[0].tracks.overlay as Array<{ name: string; muted?: boolean; elements: TimelineElement[] }>;
		// The muted Transitions track above is not reused: a new unmuted one is made.
		expect(overlay.map((track) => [track.name, track.muted, track.elements.length])).toEqual([["Transitions", true, 0], ["Transitions", false, 1]]);
		expect(overlay[1].elements[0].params.volume as number).toBeCloseTo(-12 + 12 / 60, 1);
	});

	test("crossfade needs something after the end of a compound clip before: shortened to what there is, or refused", () => {
		const compound = { type: "compound", sceneId: "inner" };
		const short = scenesWith([video("A", 0, 2, { ...compound, trimEnd: T(0.2), sourceDuration: T(2.2) }), video("B", 2, 2)]);
		expect(run(short, [{ op: "transition", match: { agentId: "B" }, type: "crossfade", duration: 1 }]).results[0]).toMatchObject({ ok: true, duration: 0.2 });
		const none = scenesWith([video("A", 0, 2, { ...compound, trimEnd: T(0), sourceDuration: T(2) }), video("B", 2, 2)]);
		expect(run(none, [{ op: "transition", match: { agentId: "B" }, type: "crossfade" }]).results[0]).toMatchObject({ ok: false, error: expect.stringContaining("no footage") });
	});

	/** A's picture at `at` seconds into its crossfade, as seconds of its file. */
	const pictureAt = (part: TimelineElement, at: number) => (part.trimStart + clipSpeed(part).sourceAt(T(at))) / TICKS_PER_SECOND;
	const crossfade = (left: number, extra: Record<string, unknown> = {}) => {
		const out = run(scenesWith([video("A", 0, 2, { trimEnd: T(left), sourceDuration: T(2 + left), ...extra }), video("B", 2, 2)]), [{ op: "transition", match: { agentId: "B" }, type: "crossfade", duration: 1 }]);
		return { result: out.results[0], part: out.scenes[0].tracks.overlay.flatMap((track): TimelineElement[] => track.elements)[0] };
	};
	test("a video before that has no footage left holds its last picture, without sound, for the whole transition", () => {
		const { result, part } = crossfade(0);
		expect(result).toMatchObject({ ok: true, duration: 1, held: true });
		expect(result).not.toHaveProperty("shortened");
		expect(part).toMatchObject({ startTime: T(2), duration: T(1), trimEnd: 0, isSourceAudioEnabled: false, retime: { rate: 0.01 } });
		expect(keys(part, "opacity")).toEqual([[0, 1], [1, 0]]);
		// The file's last hundredth of a second, never past its end.
		expect(pictureAt(part, 0)).toBeCloseTo(1.99, 6);
		expect(pictureAt(part, 1)).toBeCloseTo(2, 6);
	});

	test("a video before with a little footage left plays it at its speed, then holds the last picture", () => {
		const { result, part } = crossfade(0.4);
		expect(result).toMatchObject({ ok: true, duration: 1, held: true });
		expect(part).toMatchObject({ trimStart: T(2), trimEnd: 0, isSourceAudioEnabled: false });
		expect(pictureAt(part, 0.2)).toBeCloseTo(2.2, 5);
		expect(pictureAt(part, 0.5)).toBeGreaterThan(2.39);
		expect(pictureAt(part, 1)).toBeCloseTo(2.4, 5);
		// A clip at double speed plays what is left at double speed.
		const fast = crossfade(0.4, { retime: { rate: 2 }, trimEnd: T(0.4), sourceDuration: T(4.4) }).part;
		expect(pictureAt(fast, 0.1)).toBeCloseTo(4.2, 5);
		expect(pictureAt(fast, 1)).toBeCloseTo(4.4, 5);
		// With enough footage nothing is held.
		expect(crossfade(1).result).not.toHaveProperty("held");
	});

	test("slide-left: the clip before slides out left while the clip slides in from the right", () => {
		const out = run(pair(), [{ op: "transition", match: { agentId: "B" }, type: "slide-left", duration: 0.3 }]);
		expect(out.results[0]).toMatchObject({ ok: true });
		const tail = out.scenes[0].tracks.overlay.at(-1)!.elements[0];
		expect(keys(tail, "transform.positionX")).toEqual([[0, 0], [0.3, -1080]]);
		const incoming = out.scenes[0].tracks.main.elements.find((e) => e.id === "B")!;
		expect(keys(incoming, "transform.positionX")).toEqual([[0, 1080], [0.3, 0]]);
	});

	test("the other slides and the whip: the clip before leaves one way while the clip comes in from the other side", () => {
		const cases = [
			["slide-right", "transform.positionX", 1080],
			["slide-up", "transform.positionY", -1920],
			["slide-down", "transform.positionY", 1920],
			["whip", "transform.positionX", -1080],
		] as const;
		for (const [type, path, by] of cases) {
			const out = run(pair(), [{ op: "transition", match: { agentId: "B" }, type, duration: 0.3 }]);
			expect(out.results[0]).toMatchObject({ ok: true, type });
			const tail = out.scenes[0].tracks.overlay.at(-1)!.elements[0];
			expect(keys(tail, path)).toEqual([[0, 0], [0.3, by]]);
			const incoming = out.scenes[0].tracks.main.elements.find((e) => e.id === "B")!;
			expect(keys(incoming, path)).toEqual([[0, -by], [0.3, 0]]);
			const other = path === "transform.positionX" ? "transform.positionY" : "transform.positionX";
			expect(keys(incoming, other)).toEqual([]);
		}
	});

	test("zoom, spin and blur: only the clip before moves, growing, shrinking, turning or blurring as it fades", () => {
		const scaled = (type: string) => {
			const out = run(scenesWith([video("A", 0, 2, { params: { "transform.scaleX": 2, "transform.scaleY": 2, "transform.rotate": 10 } }), video("B", 2, 2)]),
				[{ op: "transition", match: { agentId: "B" }, type, duration: 0.5 }]);
			expect(out.results[0]).toMatchObject({ ok: true, type });
			const incoming = out.scenes[0].tracks.main.elements.find((e) => e.id === "B")!;
			expect(incoming.animations).toBeUndefined();
			return out.scenes[0].tracks.overlay.at(-1)!.elements[0];
		};
		const zoomIn = scaled("zoom-in");
		expect(keys(zoomIn, "opacity")).toEqual([[0, 1], [0.5, 0]]);
		expect(keys(zoomIn, "transform.scaleX")).toEqual([[0, 2], [0.5, 3.2]]);
		expect(keys(zoomIn, "transform.scaleY")).toEqual([[0, 2], [0.5, 3.2]]);
		expect(keys(scaled("zoom-out"), "transform.scaleX")).toEqual([[0, 2], [0.5, 1]]);
		const spin = scaled("spin");
		expect(keys(spin, "transform.rotate")).toEqual([[0, 10], [0.5, 190]]);
		expect(keys(spin, "transform.scaleY")).toEqual([[0, 2], [0.5, 0.8]]);
		const blurred = scaled("blur");
		expect(keys(blurred, "opacity")).toEqual([[0, 1], [0.5, 0]]);
		const effects = (blurred as { effects?: { id: string; type: string; params: Record<string, unknown>; enabled: boolean }[] }).effects ?? [];
		expect(effects).toHaveLength(1);
		expect(effects[0]).toMatchObject({ type: "blur", enabled: true, params: { intensity: 0 } });
		expect(keys(blurred, `effects.${effects[0].id}.params.intensity`)).toEqual([[0, 0], [0.5, 50]]);
		expect(keys(blurred, "transform.scaleX")).toEqual([]);
	});

	test("a blur is added after the effects the clip before has, which the continuation keeps", () => {
		const own = { id: "fx", type: "blur", params: { intensity: 5 }, enabled: true };
		const out = run(scenesWith([video("A", 0, 2, { effects: [own] }), video("B", 2, 2)]), [{ op: "transition", match: { agentId: "B" }, type: "whip", duration: 0.3 }]);
		const tail = out.scenes[0].tracks.overlay.at(-1)!.elements[0] as { effects?: { id: string }[] };
		expect(tail.effects?.map(({ id }) => id)[0]).toBe("fx");
		expect(tail.effects).toHaveLength(2);
		const added = tail.effects![1].id;
		expect(keys(tail as TimelineElement, `effects.${added}.params.intensity`)).toEqual([[0, 0], [0.3, 60]]);
	});

	test("no clip before, a bad type or duration, or a clip that already animates its position: refused", () => {
		const alone = scenesWith([video("B", 2, 2)]);
		expect(run(alone, [{ op: "transition", match: { agentId: "B" }, type: "crossfade" }]).results[0]).toMatchObject({ ok: false, error: expect.stringContaining("no clip ends") });
		expect(run(pair(), [{ op: "transition", match: { agentId: "B" }, type: "iris" }]).results[0]).toMatchObject({ ok: false });
		expect(run(pair(), [{ op: "transition", match: { agentId: "B" }, type: "flash", duration: 9 }]).results[0]).toMatchObject({ ok: false });
		expect(run(pair(), [{ op: "transition", match: { agentId: "B" }, type: "flash", duration: 0 }]).results[0]).toMatchObject({
			ok: false,
			error: "transition duration must be above 0 and at most 5 seconds",
		});
		const moving = scenesWith([video("A", 0, 2), video("B", 2, 2, { animations: { "transform.positionX": { keys: [{ id: "k", time: 0, value: 5 }] } } })]);
		expect(run(moving, [{ op: "transition", match: { agentId: "B" }, type: "slide-left" }]).results[0]).toMatchObject({ ok: false, error: expect.stringContaining("already animates") });
		const rising = scenesWith([video("A", 0, 2), video("B", 2, 2, { animations: { "transform.positionY": { keys: [{ id: "k", time: 0, value: 5 }] } } })]);
		expect(run(rising, [{ op: "transition", match: { agentId: "B" }, type: "slide-up" }]).results[0]).toMatchObject({ ok: false, error: expect.stringContaining("(slide-up would replace it)") });
		// A sideways slide leaves an up-and-down move alone.
		expect(run(rising, [{ op: "transition", match: { agentId: "B" }, type: "slide-right" }]).results[0]).toMatchObject({ ok: true });
	});

	test("one continuation per clip, and no blur on a compound clip before", () => {
		const slid = run(pair(), [{ op: "transition", match: { agentId: "B" }, type: "slide-left" }]);
		expect(run(slid.scenes, [{ op: "transition", match: { agentId: "B" }, type: "slide-up" }]).results[0]).toMatchObject({
			ok: false,
			error: "transition: B already has a slide-left transition (replace:true changes it)",
		});
		expect(run(slid.scenes, [{ op: "transition", match: { agentId: "B" }, type: "crossfade" }]).results[0]).toMatchObject({ ok: false });
		const inner = { ...scenesWith([])[0], id: "inner", name: "inner", isMain: false } as TScene;
		const compound = { id: "A", agentId: "A", type: "compound", name: "A", sceneId: "inner", startTime: T(0), duration: T(2), trimStart: T(0), trimEnd: T(0), params: {} } as unknown as TimelineElement;
		const nested = [...scenesWith([compound, video("B", 2, 2)]), inner];
		for (const type of ["blur", "whip"]) {
			expect(run(nested, [{ op: "transition", match: { agentId: "B" }, type }]).results[0]).toMatchObject({
				ok: false,
				error: "transition: A cannot blur (use another kind)",
			});
		}
	});

	test("a second transition reuses the Transitions track when it is free there", () => {
		const three = scenesWith([video("A", 0, 2), video("B", 2, 2), video("C", 4, 2)]);
		const out = run(three, [
			{ op: "transition", match: { agentId: "B" }, type: "crossfade", duration: 0.3 },
			{ op: "transition", match: { agentId: "C" }, type: "crossfade", duration: 0.3 },
		]);
		expect(out.results.map((r) => r.ok)).toEqual([true, true]);
		expect(out.scenes[0].tracks.overlay.length).toBe(1);
		expect(out.scenes[0].tracks.overlay[0].elements.length).toBe(2);
	});

	test.each(["crossfade", "flash"])("reapplying %s leaves the existing transition intact", (type) => {
		const op = { op: "transition", match: { agentId: "B" }, type, duration: 0.5 };
		const repeat = { ...op, duration: 0.3 };
		const first = run(pair(), [op]);
		expect(first.results[0].ok).toBe(true);

		const later = run(first.scenes, [repeat]);
		const partId = `B~${type}`;
		expect(later.scenes[0].tracks.overlay.flatMap((track): TimelineElement[] => track.elements)
			.filter((element) => element.agentId === partId)).toHaveLength(1);
		expect(later.results[0]).toMatchObject({ ok: false, error: expect.stringContaining(partId) });
		expect(later.scenes).toEqual(first.scenes);

		const together = run(pair(), [op, repeat]);
		expect(together.results.map((result) => result.ok)).toEqual([true, false]);
	});
});

describe("transitions: review fixes", () => {
	test("a flash at the start of the timeline starts at full strength (still visible)", () => {
		const out = run(scenesWith([video("B", 0, 2)]), [{ op: "transition", match: { agentId: "B" }, type: "flash", duration: 2 / 30 }]);
		const flash = out.scenes[0].tracks.overlay.at(-1)!.elements[0];
		expect(keys(flash, "opacity")[0]).toEqual([0, 1]);
		expect(keys(flash, "opacity").at(-1)![1]).toBe(0);
	});

	test("never longer than the clip it leads into", () => {
		const out = run(scenesWith([video("A", 0, 2), video("B", 2, 0.1)]), [{ op: "transition", match: { agentId: "B" }, type: "crossfade", duration: 0.5 }]);
		expect(out.results[0]).toMatchObject({ ok: true, duration: 0.1 });
	});

	test("a title's continuation goes on a text track; a hidden Transitions track is not reused", () => {
		const title = (id: string, start: number) => ({ id, agentId: id, type: "text", name: id, startTime: T(start), duration: T(2), trimStart: T(0), trimEnd: T(0), params: { content: id } }) as unknown as TimelineElement;
		const titles = scenesWith([], [{ id: "t-titles", name: "Titles", type: "text", hidden: false, elements: [title("X", 0), title("Y", 2)] }]);
		const out = run(titles, [{ op: "transition", match: { agentId: "Y" }, type: "crossfade", duration: 0.3 }]);
		expect(out.results[0]).toMatchObject({ ok: true });
		expect(out.scenes[0].tracks.overlay[0]).toMatchObject({ name: "Transitions", type: "text" });
		const hidden = scenesWith([video("A", 0, 2), video("B", 2, 2)], [{ id: "t-tr", name: "Transitions", type: "video", hidden: true, muted: true, elements: [] }]);
		const again = run(hidden, [{ op: "transition", match: { agentId: "B" }, type: "crossfade", duration: 0.3 }]);
		expect(again.scenes[0].tracks.overlay.length).toBe(2);
	});

	test("the continuation starts as the clip ended (its animated values), not from its plain settings", () => {
		let fading = video("A", 0, 2);
		fading = upsertAgentKeyframe(fading, { propertyPath: "opacity", time: 0, value: 1 }, { strict: true });
		fading = upsertAgentKeyframe(fading, { propertyPath: "opacity", time: 2, value: 0.3 }, { strict: true });
		const out = run(scenesWith([fading, video("B", 2, 2)]), [{ op: "transition", match: { agentId: "B" }, type: "crossfade", duration: 0.3 }]);
		const tail = out.scenes[0].tracks.overlay.at(-1)!.elements[0];
		expect(keys(tail, "opacity")[0][1]).toBeCloseTo(0.3, 1);
	});

	test("of clips ending at the cut, the one drawn on top is continued", () => {
		const under = video("U", 0, 2, { trimEnd: T(0), sourceDuration: T(2) });
		const top = video("V", 1, 1);
		const out = run(scenesWith([under, top, video("B", 2, 2)]), [{ op: "transition", match: { agentId: "B" }, type: "crossfade", duration: 0.3 }]);
		expect(out.results[0]).toMatchObject({ ok: true });
		expect((out.scenes[0].tracks.overlay.at(-1)!.elements[0] as { mediaId?: string }).mediaId).toBe("m-V");
	});

	test("a cut into the clip after a transition keeps the transition, at the clip's new start (#1131)", () => {
		const parts = (scenes: TScene[]) => scenes[0].tracks.overlay.flatMap((track): TimelineElement[] => track.elements)
			.map((e: TimelineElement) => [e.agentId, s(e.startTime), s(e.duration), s(e.trimStart)]);
		// Added and cut in one draft: A 0–4 s, B 4–6 s, a flash into B, then 3–5 s cut out.
		const one = run(scenesWith([video("A", 0, 4), video("B", 4, 2, { trimStart: T(4), trimEnd: T(4) })]), [
			{ op: "transition", match: { agentId: "B" }, type: "flash", duration: 0.5 },
			{ op: "cut", start: 3, end: 5 },
		]);
		expect(one.results.map((r: { ok: boolean }) => r.ok)).toEqual([true, true]);
		expect(one.scenes[0].tracks.main.elements.map((e) => [e.id, s(e.startTime), s(e.duration)])).toEqual([["A", 0, 3], ["B", 3, 1]]);
		expect(parts(one.scenes)).toEqual([["B~flash", 2.733, 0.5, 0]]);
		// A crossfade made in an earlier draft: it now continues A from its new end (source 3 s).
		const faded = run(scenesWith([video("A", 0, 4), video("B", 4, 2, { trimStart: T(4), trimEnd: T(4) })]), [
			{ op: "transition", match: { agentId: "B" }, type: "crossfade", duration: 0.5 },
		]);
		const cut = run(faded.scenes, [{ op: "cut", start: 3, end: 5 }]);
		expect(cut.results[0]).toMatchObject({ ok: true });
		expect(parts(cut.scenes)).toEqual([["B~crossfade", 3, 0.5, 3]]);
	});
});
