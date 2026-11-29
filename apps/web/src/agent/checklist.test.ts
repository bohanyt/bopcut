import { describe, expect, test } from "bun:test";
import { buildChecklist, checklistSummary, formatChecklist, lineHash, takeCoverage } from "./checklist";
import { scriptLines } from "./script-lines";
import { parseChecklistArgs } from "../../scripts/checklist";

const script = (a02 = "Eight days later a fan project was called playable.") =>
	scriptLines(`# Part 1\nA01. GTA 6 is out on consoles.\nA02. ${a02}\nA03. Who started it?\nA04. And why now?\n`);
const plan = {
	A01: { visual: { kind: "footage", asset: { path: "clips/trailer.mp4", type: "video" }, note: "launch trailer" } },
	A02: { visual: { kind: "gameplay", note: "fan project on PC", source: "record a 20 s capture", alternatives: [{ kind: "screenshot", asset: "shots/fan.png" }] } },
	A04: { visual: { kind: "b-roll", mediaId: "m-crowd", optional: true } },
};
const has = { file: (file: string) => file === "clips/trailer.mp4", media: (id: string) => id === "m-other" };

describe("recording checklist", () => {
	test("takes recorded in the editor cover the lines in their names, ranges in script order", () => {
		const covered = takeCoverage(script(), ["Voice 1 · A01", "Voice 2 · A02–A03", "Voice 3", "Music bed"]);
		expect([...covered]).toEqual([["A01", "Voice 1 · A01"], ["A02", "Voice 2 · A02–A03"], ["A03", "Voice 2 · A02–A03"]]);
	});

	test("each line: voice recorded or not, the planned visual at hand, missing with who supplies it, optional, or none", () => {
		const { items } = buildChecklist({ lines: script(), plan, voiceFiles: new Set(["A04"]), takeNames: ["Voice 2 · A02"], has });
		expect(items.map((item) => [item.code, item.voice.recorded, item.visual.status])).toEqual([
			["A01", false, "have"], ["A02", true, "missing"], ["A03", false, "none"], ["A04", true, "optional"],
		]);
		expect(items[1].visual).toEqual({ status: "missing", kind: "gameplay", what: "fan project on PC", source: "record a 20 s capture" });
		expect(items[1].alternatives).toEqual([{ status: "optional", kind: "screenshot", what: "shots/fan.png" }]);
		expect(checklistSummary(items)).toEqual({ lines: 4, voiceMissing: ["A01", "A03"], visualMissing: ["A02"], noVisual: ["A03"], optional: ["A02", "A04"], review: [], confirmed: 0 });
		const markdown = formatChecklist(items, "part-1");
		expect(markdown).toContain("- [ ] **A02** Eight days later a fan project was called playable.\n  - Voice: recorded (Voice 2 · A02)\n  - Visual: MISSING (gameplay: fan project on PC) → record a 20 s capture\n  - Alternative: optional, missing (screenshot: shots/fan.png)");
	});

	test("confirmed items stay confirmed while their line is unchanged; a changed line is flagged until confirmed again", () => {
		const first = buildChecklist({ lines: script(), plan, voiceFiles: new Set(), has, confirm: ["a01", "A02"] });
		expect(first.items.filter((item) => item.confirmed).map((item) => item.code)).toEqual(["A01", "A02"]);
		// Spacing and case alone are not a change.
		expect(lineHash("Who  started it?")).toBe(lineHash("who started it?"));
		const revised = buildChecklist({ lines: script("A week later a fan project was called playable."), plan, voiceFiles: new Set(), has, previous: first.state });
		expect(revised.items.map((item) => [item.code, item.confirmed, item.review])).toEqual([["A01", true, false], ["A02", false, true], ["A03", false, false], ["A04", false, false]]);
		const later = buildChecklist({ lines: script("A week later a fan project was called playable."), plan, voiceFiles: new Set(), has, previous: revised.state });
		expect(later.items[1]).toMatchObject({ confirmed: false, review: true });
		const reconfirmed = buildChecklist({ lines: script("A week later a fan project was called playable."), plan, voiceFiles: new Set(), has, previous: later.state, confirm: ["A02"] });
		expect(reconfirmed.items[1]).toMatchObject({ confirmed: true, review: false });
	});

	test("the command line", () => {
		expect(parseChecklistArgs(["--project-id", "p1", "--confirm", "A01, A02"])).toMatchObject({ projectId: "p1", name: "p1", voices: "voice", confirm: ["A01", "A02"] });
		expect(parseChecklistArgs(["--script", "scripts/My script.md"])).toMatchObject({ name: "My-script" });
		expect(() => parseChecklistArgs([])).toThrow("--project-id");
	});
});
