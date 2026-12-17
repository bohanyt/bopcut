import { describe, expect, mock, test } from "bun:test";
import { splitAnimationsAtTime } from "@/animation";
import { resolveAnimationPathValueAtTime } from "@/animation/resolve";
import type { ScalarChannel } from "@/animation/types";
import type { SceneTracks, TimelineElement, TScene } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND } from "@/wasm";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");
const { buildBundleScenes } = await import("./importer");
const { buildEditItems, buildSceneSnapshot } = await import("./snapshot");
const { diffEdits } = await import("./edit-log");
const { fieldsMapOf } = await import("./stale");

const X = "transform.positionX";
const Y = "transform.positionY";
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
const refused = (scenes: TScene[], op: unknown) => String(run(scenes, [op]).results[0].error);
const clips = (scenes: TScene[]) => scenes.flatMap(({ tracks }) => [...tracks.overlay, tracks.main].flatMap((track) => track.elements as TimelineElement[]));
const named = (scenes: TScene[], agentId: string) => clips(scenes).find((clip) => clip.agentId === agentId)!;
const channel = (scenes: TScene[], path: string, agentId = "box") => named(scenes, agentId).animations?.[path] as ScalarChannel | undefined;
const at = (scenes: TScene[], path: string, seconds: number, agentId = "box") =>
	resolveAnimationPathValueAtTime({ animations: named(scenes, agentId).animations, propertyPath: path, localTime: T(seconds), fallbackValue: named(scenes, agentId).params[path] as number });

const box = (extra: object = {}) => ({ op: "add", track: { name: "Shapes", type: "graphic" }, element: { agent_id: "box", name: "Box", graphic: { definitionId: "rectangle" }, start: 0, duration: 8, ...extra } });
const set = (extra: object) => ({ op: "set", match: { agentId: "box" }, ...extra });
const floating = [{ path: Y, time: 0, value: 0 }, { path: Y, time: 1, value: -20 }];

describe("rules in a draft", () => {
	test("a picture floats for its whole length from two keyframes", () => {
		const scenes = ok(empty(), box({ keyframes: floating, rules: { [Y]: { kind: "loop", mode: "mirror" } } }));
		expect(channel(scenes, Y)).toMatchObject({ rule: { kind: "loop", mode: "mirror" } });
		expect([0, 1, 2, 3, 7, 7.5].map((time) => at(scenes, Y, time))).toEqual([0, -20, 0, -20, -20, -10]);
	});

	test("numbers left out get their usual values, and each clip and property its own wiggle", () => {
		const scenes = ok(empty(), box({ rules: { [X]: { kind: "wiggle", amount: 10 }, [Y]: { kind: "wiggle", amount: 10 }, scale: { kind: "wiggle", amount: 0.05, perSecond: 1 }, opacity: { kind: "sway", amount: 0.1 } } }),
			set({ keyframes: [{ path: "transform.rotate", time: 0, value: 0 }, { path: "transform.rotate", time: 0.2, value: 30 }], rules: { "transform.rotate": { kind: "spring" } } }));
		expect(channel(scenes, X)).toEqual({ keys: [], rule: { kind: "wiggle", amount: 10, perSecond: 2, seed: expect.any(Number) } });
		expect(channel(scenes, "transform.rotate")?.rule).toEqual({ kind: "spring", past: 0.4, settle: 0.45 });
		expect(channel(scenes, "opacity")?.rule).toEqual({ kind: "sway", amount: 0.1, seconds: 3 });
		const seed = (path: string) => (channel(scenes, path)!.rule as { seed: number }).seed;
		expect(seed(X)).not.toBe(seed(Y));
		// Both sides of a size wiggle as one.
		expect(channel(scenes, "transform.scaleX")).toEqual(channel(scenes, "transform.scaleY"));
	});

	test("a rule is taken off, or written as keyframes that play the same", () => {
		const scenes = ok(empty(), box({ keyframes: floating, rules: { [Y]: { kind: "loop", mode: "mirror" }, [X]: { kind: "wiggle", amount: 30 } } }));
		const after = ok(scenes, set({ rules: { [Y]: "keyframes", [X]: null } }));
		expect(named(after, "box").animations?.[X]).toBeUndefined();
		expect(channel(after, Y)).toMatchObject({ keys: Array.from({ length: 9 }, (_, index) => ({ time: T(index), value: index % 2 === 0 ? 0 : -20 })) });
		expect(channel(after, Y)?.rule).toBeUndefined();
	});

	test("a wiggle or a sway made stronger keeps its way and where a cut left it", () => {
		const scenes = ok(empty(), box({ rules: { [X]: { kind: "wiggle", amount: 10, seed: 5 }, [Y]: { kind: "sway", amount: 10 } } }), { op: "cut", start: 2, end: 3 });
		const [, right] = clips(scenes).filter((clip) => clip.name === "Box").sort((one, other) => one.startTime - other.startTime);
		const shift = ((right.animations?.[X] as ScalarChannel).rule as { shift: number }).shift;
		expect(shift).toBe(T(3));
		const ruleAfter = (path: string, rule: object) => (clips(run(scenes, [{ op: "set", match: { id: right.id }, rules: { [path]: rule } }]).scenes).find(({ id }) => id === right.id)!.animations?.[path] as ScalarChannel).rule;
		expect(ruleAfter(X, { kind: "wiggle", amount: 20 })).toEqual({ kind: "wiggle", amount: 20, perSecond: 2, seed: 5, shift });
		expect(ruleAfter(Y, { kind: "sway", amount: 20 })).toEqual({ kind: "sway", amount: 20, seconds: 3, shift });
		// Another movement starts where the clip does.
		expect(ruleAfter(X, { kind: "wiggle", amount: 20, seed: 6 })).toEqual({ kind: "wiggle", amount: 20, perSecond: 2, seed: 6 });
		expect(ruleAfter(X, { kind: "sway", amount: 20 })).toEqual({ kind: "sway", amount: 20, seconds: 3 });
	});

	test("settings of graphics, effects and layers, and clips inside a compound clip", () => {
		const scenes = ok(empty(),
			box({ effects: [{ type: "blur", params: { intensity: 20 } }], rules: { cornerRadius: { kind: "wiggle", amount: 2 }, "effects.blur.params.intensity": { kind: "wiggle", amount: 5 } } }),
			{ op: "add", track: { name: "Layer", type: "effect" }, element: { agent_id: "layer", name: "Layer", effect: "blur", effectParams: { intensity: 20 }, start: 0, duration: 4, rules: { intensity: { kind: "wiggle", amount: 5 } } } },
			{ op: "compound", agent_id: "group", name: "Group", start: 0, duration: 4, rules: { opacity: { kind: "wiggle", amount: 0.2 } }, elements: [{ track: { name: "Inside", type: "graphic" }, agent_id: "inner", name: "Inner", graphic: { definitionId: "ellipse" }, start: 0, duration: 4, keyframes: floating, rules: { [Y]: { kind: "loop" } } }] });
		const effect = (named(scenes, "box") as { effects?: { id: string }[] }).effects![0].id;
		expect(Object.keys(named(scenes, "box").animations ?? {}).sort()).toEqual([`effects.${effect}.params.intensity`, "params.cornerRadius"].sort());
		expect(Object.keys(named(scenes, "layer").animations ?? {})).toEqual(["params.intensity"]);
		expect(channel(scenes, "opacity", "group")?.rule?.kind).toBe("wiggle");
		expect(channel(scenes, Y, "inner")?.rule).toEqual({ kind: "loop", mode: "repeat" });
	});

	test("what cannot be is refused, and says why", () => {
		const scenes = ok(empty(), box());
		expect(refused(scenes, set({ rules: { [Y]: { kind: "loop" } } }))).toContain(`rules.${Y}: a loop needs at least two keyframes (box)`);
		expect(refused(scenes, set({ rules: { [Y]: { kind: "bounce" } } }))).toContain("unknown rule \"bounce\": use loop, sway, wiggle, spring");
		expect(refused(scenes, set({ rules: { [Y]: { kind: "wiggle" } } }))).toContain("a wiggle needs amount");
		expect(refused(scenes, set({ rules: { [Y]: { kind: "sway", seconds: 2 } } }))).toContain("a sway needs amount");
		expect(refused(scenes, set({ rules: { [Y]: { kind: "sway", amount: 5, seconds: 0 } } }))).toContain("a sway needs seconds from 0.1 to 600");
		expect(refused(scenes, set({ rules: { [Y]: { kind: "wiggle", amount: 5, speed: 2 } } }))).toContain("a wiggle has no speed; it takes amount, perSecond, seed");
		expect(refused(scenes, set({ rules: { [Y]: { kind: "loop", mode: "back" } } }))).toContain("a loop's mode is repeat or mirror");
		expect(refused(scenes, set({ rules: { fill: { kind: "wiggle", amount: 1 } } }))).toContain("a color can only loop");
		expect(refused(scenes, set({ rules: { nothing: { kind: "wiggle", amount: 1 } } }))).toContain("cannot animate");
		expect(refused(scenes, set({ rules: { [Y]: "keyframes" } }))).toContain("no rule to turn into keyframes");
		expect(refused(scenes, set({ rules: [{ path: Y }] }))).toContain("rules must be {path: rule}");
		expect(refused(empty(), box({ rules: { [Y]: { kind: "spring" } } }))).toContain("at least two keyframes");
	});

	test("the snapshot shows a rule with the fields a draft takes, and the edit log what changed", () => {
		const before = ok(empty(), box({ rules: { [X]: { kind: "wiggle", amount: 10, seed: 3 } } }));
		const listed = (scenes: TScene[]) => buildSceneSnapshot({ scenes, rootSceneId: "main", mediaName: new Map() }).tracks.flatMap(({ elements }) => elements).find(({ agentId }) => agentId === "box")!;
		expect(listed(before)).toMatchObject({ hasKeyframes: false, rules: { [X]: { kind: "wiggle", amount: 10, perSecond: 2, seed: 3 } } });
		expect(listed(ok(empty(), box()))).not.toHaveProperty("rules");
		// Where a cut left it is not shown.
		const cut = ok(empty(), box({ rules: { [X]: { kind: "sway", amount: 10 } } }), { op: "cut", start: 2, end: 3 });
		for (const { rules } of buildSceneSnapshot({ scenes: cut, rootSceneId: "main", mediaName: new Map() }).tracks.flatMap(({ elements }) => elements)) expect(rules).toEqual({ [X]: { kind: "sway", amount: 10, seconds: 3 } });
		const after = ok(before, set({ rules: { [X]: { ...listed(before).rules![X] as object, amount: 12 } } }));
		expect(channel(after, X)?.rule).toEqual({ kind: "wiggle", amount: 12, perSecond: 2, seed: 3 });
		const edits = (scenes: TScene[]) => ({ projectId: "p", items: buildEditItems({ scenes, rootSceneId: "main", mediaName: new Map() } as never) }) as never;
		expect(JSON.stringify(diffEdits(edits(before), edits(after)))).toContain(`keyframes.${X}`);
	});

	test("a person's change of the same property since the snapshot is not overwritten", () => {
		const scenes = ok(empty(), box({ keyframes: floating }));
		const base = fieldsMapOf(scenes);
		const edited = ok(scenes, set({ keyframes: [{ path: Y, time: 2, value: 50 }] }));
		expect(String(run(edited, [set({ rules: { [Y]: { kind: "loop" } } })], base).results[0].error)).toContain("keyframes");
	});

	test("a start trimmed by a person since the snapshot is no change of a rule without keyframes", () => {
		const scenes = ok(empty(), box({ rules: { [Y]: { kind: "sway", amount: 10 } } }));
		const base = fieldsMapOf(scenes);
		const [{ id }] = clips(scenes);
		const trimmed = scenes.map((scene) => ({ ...scene, tracks: { ...scene.tracks, overlay: scene.tracks.overlay.map((track) => ({ ...track, elements: track.elements.map((clip) => {
			const { rightAnimations } = splitAnimationsAtTime({ animations: clip.animations, splitTime: T(1) });
			return { ...clip, startTime: T(1), trimStart: T(1), duration: T(7), animations: rightAnimations };
		}) })) } })) as TScene[];
		expect((channel(trimmed, Y)!.rule as { shift: number }).shift).toBe(T(1));
		const { scenes: after, results } = run(trimmed, [{ op: "set", match: { id }, rules: { [Y]: { kind: "sway", amount: 20 } } }], base);
		expect(results[0].error).toBeUndefined();
		expect(channel(after, Y)?.rule).toEqual({ kind: "sway", amount: 20, seconds: 3, shift: T(1) });
		const edits = (from: TScene[]) => ({ projectId: "p", items: buildEditItems({ scenes: from, rootSceneId: "main", mediaName: new Map() } as never) }) as never;
		expect(JSON.stringify(diffEdits(edits(scenes), edits(trimmed)))).not.toContain("keyframes");
	});

	test("a bundle takes them too", () => {
		const { tracks } = buildBundleScenes({
			bundle: { width: 1920, height: 1080, main: [], overlay: [{ name: "Shapes", type: "graphic", elements: [box({ keyframes: floating, rules: { [Y]: { kind: "loop" } } }).element] }], audio: [] } as never, media: new Map(), sceneId: "main",
		});
		expect((tracks.overlay[0].elements[0].animations?.[Y] as ScalarChannel).rule).toEqual({ kind: "loop", mode: "repeat" });
	});
});

describe("the op `rules`, for many clips at once", () => {
	const bars = (...extra: object[]) => ok(empty(), ...["bar-1", "bar-2", "bar-3"].map((agent_id, index) => box({ agent_id, name: "Bar", start: index, duration: 1, ...extra[index] })));
	const op = (extra: object = {}) => ({ op: "rules", match: ["bar-1", "bar-2", "bar-3"], rules: { [Y]: { kind: "wiggle", amount: 6 } }, ...extra });
	const ruleOf = (scenes: TScene[], path: string) => ["bar-1", "bar-2", "bar-3"].map((agentId) => channel(scenes, path, agentId)?.rule);

	test("each clip gets the rule, with a wiggle of its own unless a seed is given", () => {
		const { scenes, results } = run(bars(), [op({ match: ["bar-3", { agentId: "bar-1" }, { id: named(bars(), "bar-2").id, agentId: "bar-2" }] })]);
		expect(results[0]).toMatchObject({ ok: true, elements: [{ agentId: "bar-3" }, { agentId: "bar-1" }, { agentId: "bar-2" }] });
		expect(results[0].kept).toBeUndefined();
		const rules = ruleOf(scenes, Y) as { seed: number }[];
		expect(rules).toMatchObject([1, 2, 3].map(() => ({ kind: "wiggle", amount: 6, perSecond: 2 })));
		expect(new Set(rules.map(({ seed }) => seed)).size).toBe(3);
		// The same as a set of each.
		expect(rules).toEqual(ruleOf(ok(bars(), ...["bar-1", "bar-2", "bar-3"].map((agentId) => ({ op: "set", match: { agentId }, rules: op().rules }))), Y) as never);
		expect(ruleOf(ok(scenes, op({ rules: { [Y]: { kind: "wiggle", amount: 6, seed: 8 } } })), Y)).toEqual([1, 2, 3].map(() => ({ kind: "wiggle", amount: 6, perSecond: 2, seed: 8 })));
		expect(ruleOf(ok(scenes, op({ rules: { [Y]: null } })), Y)).toEqual([undefined, undefined, undefined]);
	});

	test("clips without a name for agents wiggle apart too", () => {
		const scenes = ok(empty(), ...[0, 1].map((start) => ({ op: "add", track: { name: "Shapes", type: "graphic" }, element: { name: "Bar", graphic: { definitionId: "rectangle" }, start, duration: 1 } })));
		const after = ok(scenes, op({ match: clips(scenes).map(({ id }) => id) }));
		const seeds = clips(after).map(({ animations }) => ((animations?.[Y] as ScalarChannel).rule as { seed: number }).seed);
		expect(new Set(seeds).size).toBe(2);
	});

	test("if one clip cannot have it none gets it, and the error names the clip", () => {
		const scenes = bars({ keyframes: floating }, { keyframes: floating });
		const { scenes: after, results } = run(scenes, [op({ rules: { [Y]: { kind: "loop" } } })]);
		expect(results[0].error).toBe(`rules.${Y}: a loop needs at least two keyframes (bar-3)`);
		expect(ruleOf(after, Y)).toEqual([undefined, undefined, undefined]);
		expect(refused(scenes, op({ match: ["bar-1", "bar-9"] }))).toContain("rules: bar-9: item not found");
		expect(refused(scenes, op({ match: ["bar-1", { agentId: "bar-1" }] }))).toBe("rules: bar-1 is in match twice");
		expect(refused(scenes, op({ match: { agentId: "bar-1" } }))).toContain("rules needs match:[...]");
		expect(refused(scenes, op({ match: [] }))).toContain("rules needs match:[...]");
		expect(refused(scenes, op({ rules: undefined }))).toContain("rules needs rules");
		expect(refused(scenes, op({ keyframes: [] }))).toBe("rules: unknown field keyframes; rules takes match, rules and step");
		const locked = scenes.map((scene) => ({ ...scene, tracks: { ...scene.tracks, overlay: scene.tracks.overlay.map((track) => ({ ...track, elements: track.elements.map((clip) => (clip.agentId === "bar-2" ? { ...clip, locked: true } : clip)) })) } })) as TScene[];
		expect(refused(locked, op())).toContain("bar-2");
	});

	test("what a person changed since the snapshot stays: the op fails, or with keep goes on the others", () => {
		const scenes = bars({ keyframes: floating }, { keyframes: floating }, { keyframes: floating });
		const base = fieldsMapOf(scenes);
		const edited = ok(scenes, { op: "set", match: { agentId: "bar-2" }, keyframes: [{ path: Y, time: 0.5, value: 50 }] });
		const sway = op({ rules: { [Y]: { kind: "sway", amount: 5 } } });
		const stale = run(edited, [sway], base);
		expect(stale.results[0]).toMatchObject({ ok: false, stale: true });
		expect(ruleOf(stale.scenes, Y)).toEqual([undefined, undefined, undefined]);
		const keeping = run(edited, [{ ...sway, onConflict: "keep" }], base);
		expect(keeping.results[0]).toMatchObject({ ok: true, kept: [`keyframes.${Y}`], keptOn: ["bar-2"] });
		expect(ruleOf(keeping.scenes, Y)).toMatchObject([{ kind: "sway" }, undefined, { kind: "sway" }]);
		const taking = run(edited, [{ ...sway, onConflict: "keep", take: [`keyframes.${Y}`] }], base);
		expect(taking.results[0].kept).toBeUndefined();
		expect(ruleOf(taking.scenes, Y)).toMatchObject([{ kind: "sway" }, { kind: "sway" }, { kind: "sway" }]);
	});
});
