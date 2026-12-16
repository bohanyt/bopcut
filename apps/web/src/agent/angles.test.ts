import { describe, expect, mock, test } from "bun:test";
import { angleOf } from "@/multicam/angles";
import { cutInto, FPS, multicam } from "@/multicam/__tests__/multicam-fixtures";
import type { CompoundElement, TScene } from "@/timeline";
import { getHost, t } from "@/timeline/__tests__/compound-fixtures";

mock.module("@/services/renderer/compositor/wasm-compositor", () => ({ wasmCompositor: {} }));
mock.module("@/services/renderer/gpu-renderer", () => ({ gpuRenderer: {}, initializeGpuRenderer: async () => {}, isGpuAvailable: () => false }));
const { computeAgentDraft } = await import("./draft");
const { anglesIn } = await import("./angles-server");
const { buildSceneSnapshot } = await import("./snapshot");
const { fieldsMapOf } = await import("./stale");

type Pieces = readonly (readonly [number, number, number])[];
const contentOf = (scenes: TScene[]) => scenes.find(({ multicam: made }) => made)!;
const pieces = (scenes: TScene[]) => getHost(scenes).tracks.main.elements as CompoundElement[];
const read = (scenes: TScene[]) => pieces(scenes).map((piece) => [piece.startTime / t(1), angleOf(contentOf(scenes), piece)!.number]);
/** Host has a picture for 0-60 s, Guest for 4.5-54.5 s. The pieces are the agent's: pod, pod~2, … */
const clip = (cuts: Pieces = [[0, 60, 1]], change: (elements: CompoundElement[], scenes: TScene[]) => void = () => {}) => {
	const scenes = cutInto(multicam().scenes, cuts);
	pieces(scenes).forEach((piece, index) => { piece.agentId = index ? `pod~${index + 1}` : "pod"; });
	change(pieces(scenes), scenes);
	return scenes;
};
const run = (scenes: TScene[], op: object, more: Partial<Parameters<typeof computeAgentDraft>[0]> = {}) => computeAgentDraft({
	scenes, rootSceneId: "main", ops: [{ op: "angles", match: { agentId: "pod" }, ...op }] as never, mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: FPS, ripple: true, ...more,
});

describe("the angles op", () => {
	test("shows each angle from its time on, over all pieces, and names the new ones after the clip", () => {
		const out = run(clip([[0, 10, 1], [10, 60, 2]]), { cuts: [[0, 1], [12.4, 2], [18, 1], [30.01, 2], [50, 1]] });
		expect(out.results[0]).toEqual({ op: "angles", match: { agentId: "pod" }, ok: true, changed: 5 });
		expect(read(out.scenes)).toEqual([[0, 1], [12.4, 2], [18, 1], [30, 2], [50, 1]]);
		expect(pieces(out.scenes).map(({ agentId }) => agentId)).toEqual(["pod", "pod~3", "pod~4", "pod~5", "pod~6"]);
	});

	test("the list that get_angles gives can be sent back, and changes nothing", () => {
		const scenes = clip([[0, 10, 1], [10, 20, 2], [20, 60, 1]]);
		const [found] = anglesIn(scenes);
		expect(found).toEqual({ match: { agentId: "pod" }, name: "Episode", angles: ["Host", "Guest"], sound: ["Mic"], cuts: [[0, 1], [10, 2], [20, 1]], noPicture: { 2: [[0, 4.5], [54.5, 60]] } });
		const out = run(scenes, { match: found.match, cuts: found.cuts });
		expect(out.results[0]).toEqual({ op: "angles", match: { agentId: "pod" }, ok: true, changed: 0 });
		expect(pieces(out.scenes).map(({ id }) => id)).toEqual(pieces(scenes).map(({ id }) => id));
		expect(read(out.scenes)).toEqual(read(scenes));
	});

	test("to leaves what comes after it", () => {
		expect(read(run(clip([[0, 30, 1], [30, 60, 1]]), { cuts: [[10, 2]], to: 20 }).scenes)).toEqual([[0, 1], [10, 2], [20, 1], [30, 1]]);
	});

	test("where a recording ends in the middle says which angle shows instead", () => {
		const out = run(clip(), { cuts: [[40, 2]] });
		expect(out.results[0].adjusted).toEqual([{ at: 54.5, angle: 2, shows: 1 }]);
		expect(read(out.scenes)).toEqual([[0, 1], [40, 2], [54.5, 1]]);
	});

	test.each([
		[{ cuts: [] }, "needs cuts"],
		[{ cuts: [[1, 2, 3]] }, "cuts[0] must be [time in seconds, angle]"],
		[{ cuts: [[0, 1], [5, 3]] }, "cuts[1] asks for angle 3; there are 1 Host, 2 Guest"],
		[{ cuts: [[5, 1], [5.01, 2]] }, "at least a frame apart (cuts[1])"],
		[{ cuts: [[2, 2]] }, "angle 2 (Guest) was not recorded at 2 s (cuts[0])"],
		[{ cuts: [[5, 2]], to: 4 }, "to must be after the last cut"],
		[{ cuts: [[70, 1]] }, "pod does not play between 70 s and the end"],
		[{ cuts: [[5, 2], [70, 1]] }, "pod ends at 60 s, before cuts[1]"],
		[{ cuts: [[5, 2]], angle: 2 }, "unknown field angle"],
		[{ match: { agentId: "bg" }, cuts: [[5, 2]] }, "not found"],
	])("refuses %j", (op, error) => {
		const scenes = clip();
		const out = run(scenes, op);
		expect(out.results[0].ok).toBe(false);
		expect(out.results[0].error).toContain(error);
		expect(read(out.scenes)).toEqual([[0, 1]]);
	});

	test("a locked piece is refused only when it would change", () => {
		const locked = () => clip([[0, 10, 1], [10, 60, 2]], ([first]) => { first.locked = true; });
		expect(run(locked(), { cuts: [[5, 2]] }).results[0]).toMatchObject({ ok: false, error: expect.stringContaining("locked") });
		expect(run(locked(), { cuts: [[0, 1], [10, 2], [20, 1]] }).results[0]).toMatchObject({ ok: true });
	});

	test("an angle the person chose since basedOn makes it stale; with keep it stays, and take takes it back", () => {
		const before = clip([[0, 10, 1], [10, 20, 1], [20, 60, 1]]);
		const now = structuredClone(before);
		Object.assign(pieces(now)[1], { angle: contentOf(now).multicam!.angles[1], humanFields: ["angle"] });
		const more = { base: fieldsMapOf(before) };
		const op = { cuts: [[0, 1], [15, 2], [30, 1]] };
		expect(run(now, op, more).results[0]).toMatchObject({ ok: false, error: expect.stringContaining("stale") });
		const kept = run(now, { ...op, cuts: [[0, 1], [5, 2], [12, 1], [30, 2], [40, 1]] }, { ...more, onConflict: "keep" });
		expect(kept.results[0]).toMatchObject({ ok: true, kept: ["angle"], keptAt: [[10, 20]] });
		expect(read(kept.scenes)).toEqual([[0, 1], [5, 2], [10, 2], [20, 1], [30, 2], [40, 1]]);
		const taken = run(now, { ...op, take: ["angle"] }, { ...more, onConflict: "keep" });
		expect(read(taken.scenes)).toEqual([[0, 1], [15, 2], [30, 1]]);
		expect(pieces(taken.scenes).flatMap(({ humanFields }) => humanFields ?? [])).toEqual([]);
	});

	test("take gives the angle back to the agent also where the list shows the same", () => {
		const scenes = clip([[0, 10, 1], [10, 60, 2]], ([, second]) => { second.humanFields = ["angle", "start"]; });
		const same = run(scenes, { cuts: [[10, 2]], to: 50, take: ["angle"] }, { onConflict: "keep" });
		expect(same.results[0]).toMatchObject({ ok: true, changed: 0 });
		expect(pieces(same.scenes)[1].humanFields).toEqual(["start"]);
		expect(run(scenes, { cuts: [[10, 2]], take: ["angel"] }, { onConflict: "keep" }).results[0].error).toContain("supported field paths");
	});

	test("two angles at the same time, on two tracks: each track has its own list", () => {
		const scenes = clip([[0, 30, 1], [30, 60, 1]], ([first, second], all) => {
			const { tracks } = getHost(all);
			tracks.main.elements = [first];
			tracks.overlay.unshift({ id: "t-corner", name: "Corner", type: "video", muted: false, hidden: false, elements: [{ ...second, startTime: t(10), duration: t(10), angle: contentOf(all).multicam!.angles[1] }] } as never);
		});
		const lists = anglesIn(scenes);
		expect(lists.map(({ match, cuts }) => [match, cuts])).toEqual([[{ agentId: "pod~2" }, [[10, 2]]], [{ agentId: "pod" }, [[0, 1]]]]);
		expect(buildSceneSnapshot({ scenes, rootSceneId: "main", mediaName: new Map() }).compounds[0].multicam).not.toHaveProperty("cuts");
		for (const { match, cuts } of lists) expect(run(scenes, { match, cuts }).results[0]).toMatchObject({ ok: true, changed: 0 });
		const out = run(scenes, { cuts: [[0, 1], [20, 2]] });
		expect(read(out.scenes)).toEqual([[0, 1], [20, 2]]);
		expect(anglesIn(out.scenes)[0].cuts).toEqual([[10, 2]]);
	});

	test("inside another compound clip it says to set the angle", () => {
		const grouped = computeAgentDraft({ scenes: clip(), rootSceneId: "main", ops: [{ op: "group", agent_id: "box", match: [{ agentId: "pod" }] }] as never, mediaFor: () => undefined, canvas: { width: 1920, height: 1080 }, fps: FPS, ripple: false }).scenes;
		expect(run(grouped, { cuts: [[5, 2]] }).results[0].error).toContain("inside another compound clip");
		expect(anglesIn(grouped)).toMatchObject([{ match: { agentId: "pod" }, nested: true }]);
	});
});
