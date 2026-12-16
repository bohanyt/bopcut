import { describe, expect, test } from "bun:test";
import { assetFailureReport } from "./asset-failures";

describe("a draft whose assets failed", () => {
	test("names the failed ops first, by number, kind and name, and each other op says which op held it back", () => {
		const labels = [
			{ op: "set", agentId: "title" },
			{ op: "add", name: "B-roll 1" },
			{ op: "delete", agentId: "old" },
			{ op: "add", name: "B-roll 2" },
		];
		const report = assetFailureReport(labels, [null, "Media not in project: m-gone", undefined, "Cannot read asset: shots/b2.mp4"]);
		expect(report.failed).toBe(2);
		expect(report.error).toStartWith("the assets of 2 ops failed to load, so nothing was applied");
		expect(report.error).toContain('op 2 (add "B-roll 1"): Media not in project: m-gone; op 4 (add "B-roll 2"): Cannot read asset: shots/b2.mp4.');
		expect(report.results[1]).toEqual({ op: "add", name: "B-roll 1", ok: false, error: "Media not in project: m-gone" });
		expect(report.results[0]).toEqual({ op: "set", agentId: "title", ok: false, skipped: true,
			error: 'not applied: op 2 (add "B-roll 1") failed to load its assets (Media not in project: m-gone)' });
	});

	test("an op whose video the browser cannot decode has it as data beside the reason (#1645)", () => {
		const video = { path: "ndi/arti.mov", codec: "SHQ7", hasAlpha: true, target: "vp9-webm-alpha" as const, ffmpegAvailable: false };
		const reason = "arti: Failed to save asset: ndi/arti.mov: Converting this video needs FFmpeg";
		const report = assetFailureReport([{ op: "add", name: "Arti" }, { op: "add", name: "Logo" }, { op: "add", name: "Song" }],
			[reason, undefined, "Cannot read asset: song.mp3"], [[video]]);
		// The English reason stays as it was.
		expect(report.results[0]).toEqual({ op: "add", name: "Arti", ok: false, error: reason, undecodable: [video] });
		expect(report.results[1]).not.toHaveProperty("undecodable");
		expect(report.results[2]).toEqual({ op: "add", name: "Song", ok: false, error: "Cannot read asset: song.mp3" });
	});

	test("one failed op reads in the singular; more than three are counted", () => {
		const one = assetFailureReport([{ op: "add", name: "Logo" }, { op: "set", agentId: "x" }], ["Icon not found: lgo"]);
		expect(one.error).toStartWith("the assets of 1 op failed to load");
		expect(one.error).toContain("Fix that op or leave it out, and resend.");
		const many = assetFailureReport(Array.from({ length: 6 }, (_, i) => ({ op: "add", name: `c${i}` })), Array(6).fill("missing"));
		expect(many.error).toContain("; and 3 more.");
		expect(many.error).toContain('op 1 (add "c0"): missing; op 2 (add "c1"): missing; op 3 (add "c2"): missing');
	});
});
