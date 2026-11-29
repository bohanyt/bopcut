import { describe, expect, test } from "bun:test";
import { type StoredElement, assetRows, bannedHits, changeFacts, emptyFacts, formatRows, mediaUses, parseFacts } from "./asset-facts";
import { parseAssetsArgs } from "../../scripts/assets";
import { fingerprintBytes } from "./asset-fingerprint";

const TPS = 120000;
const clip = (id: string, mediaId: string, start: number, duration: number, trimStart: number, extra: Record<string, unknown> = {}) =>
	({ id, type: "video", name: id, mediaId, startTime: start * TPS, duration: duration * TPS, trimStart: trimStart * TPS, ...extra });
const project = (main: StoredElement[], overlay: StoredElement[] = [], compound: StoredElement[] = []) => ({
	scenes: [
		{ id: "root", tracks: { main: { elements: main }, overlay: [{ elements: overlay }], audio: [] } },
		{ id: "inner", tracks: { main: { elements: compound }, overlay: [], audio: [] } },
	],
});

describe("asset facts", () => {
	test("each clip's use is the seconds of the file it plays, after its trim and speed, in every scene", () => {
		const uses = mediaUses("p1", project(
			[clip("a", "m-gun", 0, 2, 10, { agentId: "A01" }), { id: "t", type: "text", name: "Title", startTime: 0, duration: TPS }],
			[clip("b", "m-gun", 5, 2, 30, { retime: { rate: 2 } })],
			[clip("c", "m-car", 0, 1.5, 0)],
		), TPS);
		expect(uses.get("m-gun")).toEqual([
			{ projectId: "p1", sceneId: "root", elementId: "a", name: "a", agentId: "A01", at: 0, start: 10, end: 12 },
			{ projectId: "p1", sceneId: "root", elementId: "b", name: "b", at: 5, start: 30, end: 34 },
		]);
		expect(uses.get("m-car")?.map((use) => [use.sceneId, use.start, use.end])).toEqual([["inner", 0, 1.5]]);
	});

	test("a banned span is hit by any overlap; one without bounds covers the whole file", () => {
		const banned = [{ start: 11, end: 11.5, reason: "gun" }, { start: 40, reason: "logo" }];
		expect(bannedHits({ start: 10, end: 12 }, banned).map((s) => s.reason)).toEqual(["gun"]);
		expect(bannedHits({ start: 11.5, end: 12 }, banned)).toEqual([]);
		expect(bannedHits({ start: 39, end: 41 }, banned).map((s) => s.reason)).toEqual(["logo"]);
		expect(bannedHits({ start: 0, end: 1 }, [{ reason: "nudity" }]).map((s) => s.reason)).toEqual(["nudity"]);
	});

	test("changes keep tags lowercase and unique, add and remove banned spans, and set or clear the note", () => {
		const now = new Date("2026-11-30T01:00:00Z");
		let facts = changeFacts(emptyFacts(), "fp:1", { name: "gta6-020.mp4", addTags: ["Weapon", "street", "weapon"], note: "gun at 11 s" }, now);
		facts = changeFacts(facts, "fp:1", { ban: { start: 11, end: 11.5, reason: "gun in hand" } }, now);
		facts = changeFacts(facts, "fp:1", { ban: { reason: "whole file: brand logo" }, removeTags: ["street"] }, now);
		expect(facts.assets["fp:1"]).toEqual({
			name: "gta6-020.mp4", tags: ["weapon"], note: "gun at 11 s",
			banned: [{ start: 11, end: 11.5, reason: "gun in hand" }, { reason: "whole file: brand logo" }], updatedAt: now.toISOString(),
		});
		facts = changeFacts(facts, "fp:1", { unban: { index: 1 }, note: null }, now);
		expect(facts.assets["fp:1"].banned).toEqual([{ start: 11, end: 11.5, reason: "gun in hand" }]);
		expect(facts.assets["fp:1"].note).toBeUndefined();
		expect(() => changeFacts(facts, "fp:1", { ban: { start: 5, end: 4, reason: "x" } })).toThrow("ends before");
		expect(() => changeFacts(facts, "fp:1", { ban: { reason: " " } })).toThrow("reason");
		expect(() => changeFacts(facts, "fp:1", { unban: { index: 4 } })).toThrow("no banned span 5");
		// Round trip through the file.
		expect(parseFacts(JSON.stringify(facts))).toEqual(facts);
		expect(parseFacts(null)).toEqual(emptyFacts());
		expect(() => parseFacts('{"assets":[]}')).toThrow("version 1");
	});

	test("one row per file across the series' bins, with every use and the uses that play a banned span", () => {
		const facts = changeFacts(emptyFacts(), "fp:gun", { ban: { start: 11, end: 11.5, reason: "gun in hand" }, addTags: ["weapon"] });
		const media = [
			{ projectId: "p1", id: "m-gun", name: "gta6-020.mp4", type: "video", fingerprint: "fp:gun" },
			{ projectId: "p2", id: "m-gun-2", name: "gta6-020.mp4", type: "video", fingerprint: "fp:gun" },
			{ projectId: "p2", id: "m-spare", name: "spare.mp4", type: "video", fingerprint: "fp:spare" },
		];
		const uses = new Map([
			["p1/m-gun", [...mediaUses("p1", project([clip("a", "m-gun", 0, 2, 10)]), TPS).get("m-gun")!]],
			["p2/m-gun-2", [...mediaUses("p2", project([clip("b", "m-gun-2", 4, 1, 20)]), TPS).get("m-gun-2")!]],
		]);
		const rows = assetRows({ media, uses, facts });
		expect(rows.map((row) => [row.fingerprint, row.media.length, row.uses.length, row.violations.length])).toEqual([["fp:gun", 2, 2, 1], ["fp:spare", 1, 0, 0]]);
		const text = formatRows(rows, (id) => ({ p1: "Part 1", p2: "Part 2" })[id] ?? id);
		expect(text).toContain("gta6-020.mp4 [video] fp:gun used 2× (Part 1 ×1, Part 2 ×1) | tags: weapon | banned: 11–11.5 s (gun in hand)");
		expect(text).toContain('  ! Part 1 at 0 s: "a" plays 10–12 s of the file, banned 11–11.5 s (gun in hand)');
		expect(text).toContain("spare.mp4 [video] fp:spare unused");
	});

	test("the command line: series commands need projects, fact commands need a media file and a change", () => {
		expect(parseAssetsArgs(["list", "--projects", "p1,p2,p1", "--unused"])).toMatchObject({ command: "list", projects: ["p1", "p2"], unused: true });
		expect(parseAssetsArgs(["ban", "--project-id", "p1", "--media-id", "m", "--start", "11", "--end", "11.5", "--reason", "gun"]))
			.toMatchObject({ change: { ban: { start: 11, end: 11.5, reason: "gun" } } });
		expect(parseAssetsArgs(["unban", "--project-id", "p1", "--media-id", "m", "--index", "2"])).toMatchObject({ change: { unban: { index: 1 } } });
		expect(parseAssetsArgs(["tag", "--project-id", "p1", "--media-id", "m", "--clear-note"])).toMatchObject({ change: { note: null } });
		expect(() => parseAssetsArgs(["scan"])).toThrow("Give a command");
		expect(() => parseAssetsArgs(["check"])).toThrow("--projects");
		expect(() => parseAssetsArgs(["list", "--projects", "p1", "--used", "--unused"])).toThrow("not both");
		expect(() => parseAssetsArgs(["ban", "--project-id", "p1", "--media-id", "m"])).toThrow("--reason");
		expect(() => parseAssetsArgs(["tag", "--project-id", "p1", "--media-id", "m"])).toThrow("--add");
		expect(() => parseAssetsArgs(["unban", "--project-id", "p1", "--media-id", "m"])).toThrow("--index");
	});

	test("the same bytes give the same fingerprint, whatever the project; a different end gives another", () => {
		const head = new Uint8Array([1, 2, 3]), tail = new Uint8Array([9, 9]);
		expect(fingerprintBytes(5_000_000, head, tail)).toBe(fingerprintBytes(5_000_000, head.slice(), tail.slice()));
		expect(fingerprintBytes(5_000_000, head, new Uint8Array([9, 8]))).not.toBe(fingerprintBytes(5_000_000, head, tail));
		expect(fingerprintBytes(5_000_000, head, tail)).toMatch(/^fp:[0-9a-f]{24}$/);
	});
});
