import { describe, expect, mock, test } from "bun:test";
import { resolveAnimationPathValueAtTime } from "@/animation/resolve";
import { upsertPathKeyframe } from "@/animation";
import type { ScalarChannel } from "@/animation/types";
import { NUMBER_CHANNEL_LAYOUT } from "@/params";
import type { SceneTracks, TimelineElement, TScene } from "@/timeline";
import { followProperties } from "@/timeline/property-follow";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");
const { buildBundleScenes } = await import("./importer");
const { buildEditItems, buildSceneSnapshot } = await import("./snapshot");
const { diffEdits } = await import("./edit-log");
const { fieldsMapOf } = await import("./stale");

const X = "transform.positionX", Y = "transform.positionY", SX = "transform.scaleX", SY = "transform.scaleY";
const T = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND) as MediaTime;
const empty = (): TScene[] => [{
	id: "main", name: "main", isMain: true, bookmarks: [], createdAt: new Date(0), updatedAt: new Date(0),
	tracks: { main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [] }, overlay: [], audio: [] } as unknown as SceneTracks,
} as TScene];
const run = (scenes: TScene[], ops: unknown[], base?: unknown) =>
	computeAgentDraft({ scenes, rootSceneId: "main", ops: ops as never, mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: { numerator: 30, denominator: 1 }, ripple: false, ...(base ? { base: base as never } : {}) });
const ok = (scenes: TScene[], ...ops: unknown[]) => {
	const { scenes: after, results } = run(scenes, ops);
	expect(results.map(({ error }) => error)).toEqual(ops.map(() => undefined));
	return after;
};
const refused = (scenes: TScene[], ...ops: unknown[]) => String(run(scenes, ops).results.at(-1)!.error);
const named = (scenes: TScene[], agentId: string) => scenes.flatMap(({ tracks }) => [...tracks.overlay, tracks.main].flatMap((track) => track.elements as TimelineElement[])).find((clip) => clip.agentId === agentId)!;
const channel = (scenes: TScene[], agentId: string, path: string) => named(scenes, agentId).animations?.[path] as ScalarChannel | undefined;
const at = (scenes: TScene[], agentId: string, path: string, seconds: number) => {
	const clip = named(scenes, agentId);
	return resolveAnimationPathValueAtTime({ animations: clip.animations, propertyPath: path, localTime: T(seconds) - clip.startTime, fallbackValue: clip.params[path] as number });
};

const bar = (name: string, extra: object = {}) => ({ op: "add", track: { name: `Track ${name}`, type: "graphic" }, element: { agent_id: name, name, graphic: { definitionId: "rectangle" }, start: 0, duration: 8, ...extra } });
const growing = [{ path: "scale", time: 0, value: 0.2 }, { path: "scale", time: 1, value: 1 }];
const set = (agentId: string, extra: object) => ({ op: "set", match: { agentId }, ...extra });
const follow = (extra: object = {}) => ({ kind: "follow", to: "bar-1", ...extra });
const bars = (...more: unknown[]) => ok(empty(), bar("bar-1", { keyframes: growing }), bar("bar-2", { start: 1 }), bar("bar-3", { start: 2 }), ...more);
const listed = (scenes: TScene[], agentId: string) => buildSceneSnapshot({ scenes, rootSceneId: "main", mediaName: new Map() }).tracks.flatMap(({ elements }) => elements).find((element) => element.agentId === agentId)!;
const locked = (scenes: TScene[], agentId: string) => scenes.map((scene) => ({ ...scene, tracks: { ...scene.tracks, overlay: scene.tracks.overlay.map((track) => ({ ...track, elements: (track.elements as TimelineElement[]).map((clip) => (clip.agentId === agentId ? { ...clip, locked: true } : clip)) })) } })) as TScene[];

describe("a clip that follows another, in a draft", () => {
	test("has the same value at the same moment; what is left out is the same property, once as much, at once", () => {
		const scenes = bars(set("bar-2", { rules: { scale: follow({ delay: 0.1 }) } }));
		for (const path of [SX, SY]) {
			expect(channel(scenes, "bar-2", path)?.follow).toEqual({ to: [named(scenes, "bar-1").id], path, amount: 1, offset: 0, delay: 0.1 });
			expect([1, 1.1].map((time) => at(scenes, "bar-2", path, time))).toEqual([0.92, 1].map((value) => expect.closeTo(value, 6)));
		}
		// By id in a list, and another property.
		const { id } = named(scenes, "bar-1");
		expect(at(ok(scenes, set("bar-3", { rules: { [X]: { kind: "follow", to: [id], path: SX, amount: 100 } } })), "bar-3", X, 2)).toBe(100);
	});

	test("goes on following when the other clip is changed, moved or replaced by one with its name", () => {
		const scenes = bars(set("bar-2", { rules: { scale: follow() } }), set("bar-3", { rules: { scale: follow({ to: "bar-2", amount: 2 }) } }));
		const changed = ok(scenes, set("bar-1", { keyframes: [{ path: "scale", time: 2, value: 3 }], start: 0.5 }));
		expect([1.5, 2.5].map((time) => at(changed, "bar-3", SX, time))).toEqual([2, 6]);
		const replaced = ok(scenes, { op: "replace", match: { agentId: "bar-1" }, element: { graphic: { definitionId: "ellipse" }, keyframes: [{ path: "scale", time: 0, value: 0.7 }, { path: "scale", time: 4, value: 0.7 }] } });
		expect(at(replaced, "bar-2", SX, 3)).toBeCloseTo(0.7, 6);
		expect(channel(replaced, "bar-2", SX)?.follow?.to).toEqual([named(replaced, "bar-1").id]);
		// Deleted, the movement stays as keyframes.
		const deleted = ok(scenes, { op: "delete", match: { agentId: "bar-1" } });
		expect(channel(deleted, "bar-2", SX)).not.toHaveProperty("follow");
		expect(at(deleted, "bar-2", SX, 1)).toBe(1);
		expect(at(deleted, "bar-3", SX, 1)).toBe(2);
	});

	test("keep starts from how it is now, at the start of the clip or at a moment given", () => {
		const scenes = ok(empty(), bar("bar-1", { keyframes: [{ path: X, time: 0, value: 0 }, { path: X, time: 4, value: 400 }, ...growing] }), bar("bar-2", { start: 2, params: { [X]: 50, [SX]: 0.5, [SY]: 0.25 } }));
		const kept = ok(scenes, set("bar-2", { rules: { [X]: follow({ keep: true }), scale: follow({ keep: true, at: 0.5 }) } }));
		expect(channel(kept, "bar-2", X)?.follow).toMatchObject({ amount: 1, offset: -150 });
		expect([SX, SY].map((path) => channel(kept, "bar-2", path)?.follow)).toMatchObject([{ amount: 0.833333333, offset: 0 }, { amount: 0.416666667, offset: 0 }]);
		expect(at(ok(scenes, set("bar-2", { rules: { [X]: follow({ keep: true, at: 4, amount: -1 }) } })), "bar-2", X, 4)).toBe(50);
		expect(listed(kept, "bar-2").rules).toMatchObject({ [X]: { kind: "follow", to: "bar-1", offset: -150 } });
	});

	test("many clips one after the other, with a step", () => {
		const op = { op: "rules", match: ["bar-2", "bar-3"], rules: { scale: follow({ delay: 0.1 }) }, step: 0.1 };
		const scenes = ok(bars(), op);
		expect(["bar-2", "bar-3"].map((name) => channel(scenes, name, SX)?.follow?.delay)).toEqual([0.1, 0.2]);
		expect(refused(bars(), { ...op, rules: { [Y]: { kind: "wiggle", amount: 2 } } })).toBe("rules: step is for clips that follow another: give a follow in rules");
		expect(refused(bars(), { ...op, step: "fast" })).toBe("rules: step is in seconds");
		const none = run(bars(), [{ ...op, match: ["bar-2", "bar-1"] }]);
		expect(none.results[0].error).toBe("rules.scale: a clip cannot follow itself (bar-1)");
		expect(channel(none.scenes, "bar-2", SX)).toBeUndefined();
	});

	test("taken off it stays as it is at its start, with another rule or keyframes of its own in the same op", () => {
		const scenes = bars(set("bar-2", { rules: { scale: follow() } }), set("bar-3", { rules: { scale: follow({ amount: 2 }) } }));
		const off = ok(scenes, set("bar-2", { rules: { scale: null } }));
		expect(channel(off, "bar-2", SX)).toBeUndefined();
		expect(named(off, "bar-2").params).toMatchObject({ [SX]: 1, [SY]: 1 });
		const own = ok(scenes, set("bar-2", { rules: { scale: null }, keyframes: [{ path: "scale", time: 0, value: 3 }] }));
		expect(channel(own, "bar-2", SX)).toMatchObject({ keys: [{ value: 3 }] });
		expect(named(ok(scenes, set("bar-2", { rules: { scale: null }, params: { [SX]: 4 } })), "bar-2").params[SX]).toBe(4);
		const sways = ok(scenes, set("bar-3", { rules: { scale: { kind: "sway", amount: 0.1 } } }));
		expect(channel(sways, "bar-3", SX)).toEqual({ keys: [], rule: { kind: "sway", amount: 0.1, seconds: 3 } });
		expect(named(sways, "bar-3").params[SX]).toBe(2);
		const written = ok(scenes, set("bar-3", { rules: { scale: "keyframes" } }));
		expect(channel(written, "bar-3", SX)).not.toHaveProperty("follow");
		expect(at(written, "bar-3", SX, 2)).toBe(2);
		// Every keyframe dropped, it follows nothing either.
		expect(channel(ok(scenes, set("bar-2", { keyframes: [], keyframesMode: "replace" })), "bar-2", SX)).toBeUndefined();
	});

	test("clips inside a compound clip, and those of a bundle, follow each other", () => {
		const inner = (name: string, extra: object) => ({ track: { name, type: "graphic" }, agent_id: name, name, graphic: { definitionId: "ellipse" }, start: 0, duration: 4, ...extra });
		const scenes = ok(empty(), { op: "compound", agent_id: "group", name: "Group", start: 0, duration: 4, elements: [inner("a", { rules: { scale: follow({ to: "b" }) } }), inner("b", { keyframes: growing })] });
		expect(at(scenes, "a", SX, 1)).toBe(1);
		expect(refused(scenes, bar("bar-1", { rules: { scale: follow({ to: "b" }) } }))).toBe('rules.scale: "b" is in another scene; a clip can only follow one on the same timeline (bar-1)');
		const { tracks } = buildBundleScenes({ bundle: { width: 1920, height: 1080, main: [], overlay: [
			{ name: "One", type: "graphic", elements: [bar("bar-2", { rules: { scale: follow({ amount: 0.5 }) } }).element] }, { name: "Two", type: "graphic", elements: [bar("bar-1", { keyframes: growing }).element] },
		], audio: [] } as never, media: new Map(), sceneId: "main" });
		expect((tracks.overlay[0].elements[0].animations?.[SX] as ScalarChannel).keys.map(({ value }) => value)).toEqual([0.1, 0.5]);
	});
});

describe("what cannot be followed is refused, and says why", () => {
	const cases: [string, object, string][] = [
		["no such clip", { [Y]: follow({ to: "bar-9" }) }, `rules.${Y}: there is no clip "bar-9" in this scene to follow (bar-2)`],
		["itself", { scale: follow({ to: "bar-2" }) }, "rules.scale: a clip cannot follow itself (bar-2)"],
		["a property it has not", { [Y]: follow({ path: "fontSize" }) }, `rules.${Y}: "bar-1" has no "fontSize"; its number properties are `],
		["a color", { [Y]: follow({ path: "fill" }) }, `rules.${Y}: "fill" of "bar-1" is not a number, so it cannot be followed (bar-2)`],
		["a color that follows", { fill: follow() }, "rules.fill: a follow works on numbers (bar-2)"],
		["keep with offset", { [Y]: follow({ keep: true, offset: 3 }) }, `rules.${Y}: give keep or offset, not both (bar-2)`],
		["at without keep", { [Y]: follow({ at: 3 }) }, "at goes with keep"],
		["too late", { [Y]: follow({ delay: 11 }) }, "delay is in seconds, from -10 to 10"],
		["a word for a number", { [Y]: follow({ amount: "half" }) }, "amount is a number"],
		["nothing to follow", { [Y]: { kind: "follow" } }, "a follow needs to, the clip to follow by its agentId or id"],
		["a field it has not", { [Y]: follow({ speed: 2 }) }, "a follow has no speed; it takes to, path, amount, offset, delay, keep, at"],
		["no property", { nothing: follow() }, "cannot animate"],
		["another rule", { [Y]: { kind: "chase" } }, 'unknown rule "chase": use loop, sway, wiggle, spring, follow'],
	];
	for (const [name, rules, why] of cases) test(name, () => {
		const scenes = bars();
		const { scenes: after, results } = run(scenes, [set("bar-2", { rules })]);
		expect(results[0].error).toContain(why);
		expect(named(after, "bar-2")).toEqual(named(scenes, "bar-2"));
	});

	test("a circle, with the way round", () => {
		const scenes = bars(set("bar-3", { rules: { scale: follow({ to: "bar-2" }) } }), set("bar-1", { rules: { scale: follow({ to: "bar-3" }) } }));
		expect(refused(scenes, set("bar-2", { rules: { scale: follow() } }))).toBe('rules.scale: "bar-1" already follows this one (bar-1 > bar-3 > bar-2) (bar-2)');
		// Another property is no circle.
		expect(channel(ok(scenes, set("bar-2", { rules: { [Y]: follow() } })), "bar-2", Y)?.follow).toBeDefined();
		expect(refused(empty(), bar("bar-1", { rules: { scale: follow({ to: "bar-1" }) } }))).toContain("a clip cannot follow itself");
	});

	test("a keyframe or a value on a property that follows, as it would not show", () => {
		const scenes = bars(set("bar-2", { rules: { scale: follow(), opacity: follow(), cornerRadius: follow() } }));
		expect(refused(scenes, set("bar-2", { keyframes: [{ path: "scale", time: 0, value: 1 }] })))
			.toBe('keyframes.scale: it follows "bar-1", so its keyframes come from there. Change them on "bar-1", or give "rules":{"scale":null} in the same op (bar-2)');
		expect(refused(scenes, set("bar-2", { params: { opacity: 0.5 } }))).toBe('params.opacity: it follows "bar-1". Change offset or amount of its rule (bar-2)');
		expect(refused(scenes, set("bar-2", { params: { cornerRadius: 5 } }))).toContain('params.cornerRadius: it follows "bar-1"');
		expect(named(ok(scenes, set("bar-2", { params: { [X]: 5 } })), "bar-2").params[X]).toBe(5);
		// In the op that makes it follow they would be gone at once, in a new clip too.
		const both = { keyframes: [{ path: "opacity", time: 0, value: 1 }, { path: SX, time: 0, value: 3 }], rules: { scale: follow() } };
		const why = `keyframes.${SX}: \`rules\` of the same op has it follow another clip, where its keyframes come from; leave out one of the two`;
		expect(refused(bars(), set("bar-3", both))).toBe(`${why} (bar-3)`);
		expect(refused(bars(), bar("bar-4", both))).toBe(`${why} (bar-4)`);
		expect(ok(bars(), set("bar-3", { ...both, keyframes: both.keyframes.slice(0, 1) }))).toBeDefined();
		// The clip itself can be locked; the one it follows need not be open.
		expect(refused(locked(scenes, "bar-2"), set("bar-2", { rules: { opacity: null } }))).toContain("locked");
		expect(channel(ok(locked(bars(), "bar-1"), set("bar-2", { rules: { opacity: follow() } })), "bar-2", "opacity")?.follow).toBeDefined();
	});
});

describe("what an agent reads", () => {
	test("the snapshot shows what is followed as a draft takes it, not the keyframes it gets", () => {
		const scenes = bars(set("bar-1", { rules: { [Y]: { kind: "wiggle", amount: 5 } } }), set("bar-2", { rules: { scale: follow({ delay: 0.1 }), [Y]: follow({ amount: -1, offset: 4 }), opacity: follow({ path: "cornerRadius" }) } }));
		const { rules, hasKeyframes } = listed(scenes, "bar-2");
		expect(hasKeyframes).toBe(false);
		expect(rules).toEqual({
			scale: { kind: "follow", to: "bar-1", delay: 0.1 }, [Y]: { kind: "follow", to: "bar-1", amount: -1, offset: 4 },
			opacity: { kind: "follow", to: "bar-1", path: "params.cornerRadius" },
		});
		expect(listed(scenes, "bar-1").hasKeyframes).toBe(true);
		// Given back, it is the same.
		const again = ok(scenes, set("bar-2", { rules }));
		expect(named(again, "bar-2").animations).toEqual(named(scenes, "bar-2").animations);
		// The sides of a size apart, where they are not alike.
		const apart = ok(scenes, set("bar-2", { rules: { [SY]: follow({ path: SX }) } }));
		expect(listed(apart, "bar-2").rules).toMatchObject({ [SX]: { kind: "follow", to: "bar-1", delay: 0.1 }, [SY]: { kind: "follow", to: "bar-1", path: SX } });
	});

	test("a change of the clip followed makes nothing stale on the one that follows, and is not logged there", () => {
		const scenes = bars(set("bar-2", { rules: { scale: follow() } }));
		const base = fieldsMapOf(scenes);
		const byPerson = scenes.map((scene) => {
			const change = (clip: TimelineElement): TimelineElement => (clip.agentId !== "bar-1" ? clip : { ...clip, animations: upsertPathKeyframe({ animations: clip.animations, propertyPath: SX, time: T(1), value: 2, channelLayout: NUMBER_CHANNEL_LAYOUT, coerceValue: ({ value }) => value, interpolation: "linear" }) });
			const tracks = { ...scene.tracks, overlay: scene.tracks.overlay.map((track) => ({ ...track, elements: (track.elements as TimelineElement[]).map(change) })) } as SceneTracks;
			return { ...scene, tracks: followProperties({ before: scene.tracks, after: tracks }) };
		});
		expect(at(byPerson, "bar-2", SX, 1)).toBe(2);
		const edits = (of: TScene[]) => ({ projectId: "p", items: buildEditItems({ scenes: of, rootSceneId: "main", mediaName: new Map() } as never) }) as never;
		const log = JSON.stringify(diffEdits(edits(scenes), edits(byPerson)));
		expect(log).toContain("bar-1");
		expect(log).not.toContain("bar-2");
		expect(run(byPerson, [set("bar-2", { rules: { scale: follow({ delay: 0.5 }) } })], base).results[0].error).toBeUndefined();
		// The link itself changed by a person is.
		const other = ok(scenes, set("bar-2", { rules: { scale: follow({ amount: 2 }) } }));
		expect(JSON.stringify(diffEdits(edits(scenes), edits(other)))).toContain(`keyframes.${SX}`);
		expect(run(other, [set("bar-2", { rules: { scale: follow({ delay: 0.5 }) } })], base).results[0]).toMatchObject({ ok: false, stale: true });
	});
});
