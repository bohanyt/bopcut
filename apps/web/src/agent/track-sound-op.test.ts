import { expect, test } from "bun:test";
import type { SceneTracks, TScene } from "@/timeline";
import { audio, scene, text, video } from "@/timeline/__tests__/compound-fixtures";
import { computeAgentDraft, type DraftOp } from "./draft";

const track = (id: string, name: string, more: object = {}) => ({ id, name, type: "audio", muted: false, elements: [audio(`${id}-clip`, 0, 2)], ...more });
const scenes: TScene[] = [scene("main", {
	main: { id: "t-main", name: "Main", type: "video", muted: false, hidden: false, elements: [video("cam", 0, 10)] },
	overlay: [{ id: "t-title", name: "Titles", type: "text", hidden: false, elements: [text("title", 0, 2)] }],
	audio: [track("t-vo", "Voice", { audioFx: { compOn: true, compRatio: 3 } }), track("t-a", "Twin"), track("t-b", "Twin"), track("t-shut", "Shut", { locked: true })],
} as unknown as SceneTracks)];
function run(...ops: object[]) {
	const out = computeAgentDraft({ scenes, rootSceneId: "main", ops: ops as DraftOp[], mediaFor: () => undefined, canvas: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, ripple: false });
	const { tracks } = out.scenes[0];
	return { results: out.results, fx: (id: string) => [tracks.main, ...tracks.audio].find((each) => each.id === id)?.audioFx };
}

test("track-sound changes the settings it names, on a track by name or id, and says which effects it has", () => {
	const out = run({ op: "track-sound", track: "Voice", params: { compThreshold: -24, revOn: true } }, { op: "track-sound", track: "t-main", params: { audioEffect: "radio" } });
	expect(out.fx("t-vo")).toEqual({ compOn: true, compRatio: 3, compThreshold: -24, revOn: true });
	expect(out.fx("t-main")).toEqual({ audioEffect: "radio" });
	expect(out.results).toMatchObject([{ ok: true, track: "Voice", effects: ["comp", "rev"] }, { ok: true, track: "Main", effects: ["fx"] }]);
	// The timeline it was given stays as it was.
	expect(scenes[0].tracks.audio[0].audioFx).toEqual({ compOn: true, compRatio: 3 });
	expect(run({ op: "track-sound", track: "Voice", clear: true }).fx("t-vo")).toBeUndefined();
	expect(run({ op: "track-sound", track: "Voice", clear: true, params: { satOn: true } }).fx("t-vo")).toEqual({ satOn: true });
});

test("track-sound says what is wrong with the track or the setting", () => {
	const error = (op: object) => run({ op: "track-sound", ...op }).results[0].error;
	expect(error({ track: "Gone", params: { compOn: true } })).toContain("no track Gone");
	expect(error({ track: "Twin", params: { compOn: true } })).toContain("use the id");
	expect(error({ track: "Titles", params: { compOn: true } })).toContain("without sound");
	expect(error({ track: "Shut", params: { compOn: true } })).toContain("locked");
	expect(error({ track: "Voice", params: { compTreshold: -20 } })).toContain('did you mean "compThreshold"');
	expect(error({ track: "Voice", params: { volume: -6 } })).toContain('no param "volume"');
	expect(error({ track: "Voice", params: { compThreshold: "loud" } })).toContain("does not take");
	expect(error({ track: "Voice" })).toContain("needs params");
	expect(error({ track: "Voice", param: {} })).toContain("unknown field param");
});
