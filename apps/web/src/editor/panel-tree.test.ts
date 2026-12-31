import { describe, expect, test } from "bun:test";
import { PANEL_CONFIG } from "@/panels/layout";
import { DOCK_PANELS, isDockTree, landing, leastWithHidden, movePanel, neighborOf, panelsIn, resizeAt, besideTimeline, sideAt, timelineColumn, treeOf, withTimeline, sizesWithHidden, withScript, type DockGroup, type DockNode, type DockSide } from "./panel-tree";

const classic = treeOf({ layout: "classic", ...PANEL_CONFIG }, 40);
/** The tree in one line: rows as [a b], columns as (a b). */
const said = (node: DockNode): string => (typeof node === "string" ? node : `${node.row ? "[" : "("}${node.parts.map((part) => said(part.node)).join(" ")}${node.row ? "]" : ")"}`);
const sizes = (node: DockNode): number[][] => (typeof node === "string" ? [] : [node.parts.map((part) => Math.round(part.size)), ...node.parts.flatMap((part) => sizes(part.node))]);

describe("the arrangement of the panels", () => {
	test("starts as the editor's own three", () => {
		expect(said(classic)).toBe("([assets preview properties] timeline)");
		expect(sizes(classic)).toEqual([[60, 40], [25, 50, 25]]);
		expect(said(treeOf({ layout: "preview-right", ...PANEL_CONFIG }, 50))).toBe("[([assets properties] timeline) preview]");
		expect(said(treeOf({ layout: "monitors", ...PANEL_CONFIG }, 45))).toBe("([properties preview] [assets timeline])");
	});

	test("two panels trade places and keep the sizes of the places", () => {
		const moved = movePanel(classic, { panel: "assets", onto: "properties", side: "middle" });
		expect(said(moved)).toBe("([properties preview assets] timeline)");
		expect(sizes(moved)).toEqual(sizes(classic));
		expect(said(movePanel(classic, { panel: "timeline", onto: "preview", side: "middle" }))).toBe("([assets timeline properties] preview)");
	});

	test("a panel goes beside another one, and no group of one is left", () => {
		expect(said(movePanel(classic, { panel: "properties", onto: "assets", side: "below" }))).toBe("([(assets properties) preview] timeline)");
		const beside = movePanel(classic, { panel: "properties", onto: "timeline", side: "right" });
		expect(said(beside)).toBe("([assets preview] [timeline properties])");
		expect(sizes(beside)).toEqual([[60, 40], [33, 67], [50, 50]]);
		// In a row that goes the same way it becomes one of the row.
		expect(said(movePanel(classic, { panel: "properties", onto: "assets", side: "left" }))).toBe("([properties assets preview] timeline)");
		expect(said(movePanel(classic, { panel: "timeline", onto: "assets", side: "left" }))).toBe("[timeline assets preview properties]");
	});

	test("whatever is moved, every panel is there once and the sizes add up", () => {
		let tree: DockNode = classic;
		const sides: DockSide[] = ["middle", "left", "right", "above", "below"];
		for (let i = 0; i < 400; i++) {
			tree = movePanel(tree, { panel: DOCK_PANELS[(i * 7) % 4], onto: DOCK_PANELS[(i * 3 + (i >> 2)) % 4], side: sides[(i * 11 + (i >> 3)) % 5] });
			expect(isDockTree(tree)).toBe(true);
			for (const group of allSizes(tree)) expect(Math.abs(group - 100)).toBeLessThan(0.001);
		}
	});

	test("the script gets a place of its own where it stood in the preview's", () => {
		const above = withScript(classic, { isBeside: false, share: 40 });
		expect(said(above)).toBe("([assets (script preview) properties] timeline)");
		expect(sizes(above)).toEqual([[60, 40], [25, 50, 25], [40, 60]]);
		// Beside the preview it is one of the row.
		const beside = withScript(classic, { isBeside: true, share: 40 });
		expect(said(beside)).toBe("([assets script preview properties] timeline)");
		expect(sizes(beside)[1]).toEqual([25, 20, 30, 25]);
		expect(withScript(beside, { isBeside: false, share: 40 })).toBe(beside);
		expect(said(movePanel(above, { panel: "script", onto: "timeline", side: "right" }))).toBe("([assets preview properties] [timeline script])");
		expect(said(movePanel(above, { panel: "script", onto: "preview", side: "middle" }))).toBe("([assets (preview script) properties] timeline)");
		expect(isDockTree(above)).toBe(true);
		let tree: DockNode = above;
		for (let i = 0; i < 400; i++) {
			tree = movePanel(tree, { panel: DOCK_PANELS[(i * 7) % 5], onto: DOCK_PANELS[(i * 3 + (i >> 2)) % 5], side: (["middle", "left", "right", "above", "below"] as const)[(i * 11 + (i >> 3)) % 5] });
			expect(isDockTree(tree) && panelsIn(tree).length === 5).toBe(true);
		}
	});

	test("while the script is closed it keeps its share, and the others divide the rest", () => {
		const row = (withScript(classic, { isBeside: true, share: 40 }) as DockGroup).parts[0].node as DockGroup;
		const all = sizesWithHidden(row, [50, 25, 25], "script").map(Math.round);
		expect(all).toEqual([40, 20, 20, 20]);
		// Pulled as small as it goes, a part is still large enough when the script opens: nothing is taken from the script.
		const least = leastWithHidden(row, "script");
		expect(sizesWithHidden(row, [least, 100 - 2 * least, least], "script")[0]).toBeCloseTo(10);
		expect(leastWithHidden(row, null)).toBeCloseTo(10);
		expect(leastWithHidden({ row: true, parts: [{ node: "script", size: 90 }, { node: "assets", size: 5 }, { node: "preview", size: 5 }] }, "script")).toBe(50);
		// Another group, or one that is drawn with the script, has its own sizes.
		expect(sizesWithHidden(classic, [70, 30], "script")).toEqual([70, 30]);
		expect(sizesWithHidden(row, [25, 25, 25, 25], "script")).toEqual([25, 25, 25, 25]);
	});

	test("on itself nothing moves", () => {
		expect(movePanel(classic, { panel: "assets", onto: "assets", side: "left" })).toBe(classic);
	});

	test("sizes are kept where they were pulled", () => {
		expect(sizes(resizeAt(classic, [0], [30, 40, 30]))).toEqual([[60, 40], [30, 40, 30]]);
		expect(sizes(resizeAt(classic, [], [70, 30]))).toEqual([[70, 30], [25, 50, 25]]);
		expect(resizeAt(classic, [0], [50, 50])).toEqual(classic);
	});

	test("the timeline of footage work has a height of its own in any arrangement", () => {
		expect(timelineColumn(classic)).toEqual({ path: [], part: 1 });
		expect(sizes(withTimeline(classic, 62))).toEqual([[38, 62], [25, 50, 25]]);
		const inRow = movePanel(classic, { panel: "properties", onto: "timeline", side: "right" });
		expect(sizes(withTimeline(inRow, 50))[0]).toEqual([50, 50]);
		const right = treeOf({ layout: "preview-right", ...PANEL_CONFIG }, 50);
		expect(timelineColumn(right)).toEqual({ path: [0], part: 1 });
		expect(sizes(withTimeline(right, 70))[1]).toEqual([30, 70]);
		// Pulled in footage work: the others are kept, and the height of the timeline in other projects stays.
		const three = movePanel(classic, { panel: "assets", onto: "timeline", side: "above" });
		expect(sizes(three)[0]).toEqual([60, 20, 20]);
		expect(sizes(besideTimeline(three, [10, 30, 60]))[0]).toEqual([20, 60, 20]);
		// Beside all others it has the whole height.
		const beside = movePanel(classic, { panel: "timeline", onto: "assets", side: "left" });
		expect(timelineColumn(beside)).toBeNull();
		expect(withTimeline(beside, 70)).toBe(beside);
	});

	test("what was stored is taken only when it is whole", () => {
		expect(isDockTree(JSON.parse(JSON.stringify(classic)))).toBe(true);
		for (const broken of [null, "assets", {}, { row: true, parts: [] }, { row: true, parts: [{ node: "assets", size: 50 }, { node: "assets", size: 50 }] }, { ...classic, parts: [classic.parts[0], { node: "script", size: 40 }] }]) expect(isDockTree(broken)).toBe(false);
		expect(panelsIn(classic)).toEqual(["assets", "preview", "properties", "timeline"]);
	});
});

const allSizes = (node: DockNode): number[] => (typeof node === "string" ? [] : [node.parts.reduce((sum, { size }) => sum + size, 0), ...node.parts.flatMap((part) => allSizes(part.node))]);

describe("where a panel lands", () => {
	const rect = { left: 100, top: 50, width: 400, height: 200 };
	test("the outer quarter is beside, the middle is its place", () => {
		expect(sideAt({ x: 300, y: 150 }, rect)).toBe("middle");
		expect(sideAt({ x: 120, y: 150 }, rect)).toBe("left");
		expect(sideAt({ x: 490, y: 150 }, rect)).toBe("right");
		expect(sideAt({ x: 300, y: 60 }, rect)).toBe("above");
		expect(sideAt({ x: 300, y: 245 }, rect)).toBe("below");
		expect(landing(rect, "right")).toEqual({ left: 300, top: 50, width: 200, height: 200 });
		expect(landing(rect, "middle")).toBe(rect);
	});

	test("the arrow keys find what is next to it on the screen", () => {
		const rects = {
			assets: { left: 0, top: 0, width: 250, height: 300 },
			preview: { left: 252, top: 0, width: 500, height: 300 },
			properties: { left: 754, top: 0, width: 246, height: 300 },
			timeline: { left: 0, top: 302, width: 1000, height: 200 },
		};
		expect(neighborOf(rects, "assets", "right")).toBe("preview");
		expect(neighborOf(rects, "properties", "left")).toBe("preview");
		expect(neighborOf(rects, "preview", "below")).toBe("timeline");
		// The widest of those above it.
		expect(neighborOf(rects, "timeline", "above")).toBe("preview");
		expect(neighborOf(rects, "assets", "left")).toBeNull();
	});
});
