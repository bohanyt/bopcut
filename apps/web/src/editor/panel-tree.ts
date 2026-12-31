/** The panels that are always in an arrangement. */
const ALWAYS = ["assets", "preview", "properties", "timeline"] as const;
/** The panels of the editor that can stand somewhere else. The script shares the preview's place until one of the two is moved. */
export const DOCK_PANELS = [...ALWAYS, "script"] as const;
export type DockPanel = (typeof DOCK_PANELS)[number];

/** Panels side by side (`row`) or under each other. `size` is the share of each part in percent. */
export interface DockGroup {
	row: boolean;
	parts: { node: DockNode; size: number }[];
}
export type DockNode = DockPanel | DockGroup;

/** Where a panel is let go on another one: on its middle they trade places, else it goes beside it. */
export type DockSide = "middle" | "left" | "right" | "above" | "below";
export interface Rect {
	left: number;
	top: number;
	width: number;
	height: number;
}

/** The least share of a part in its group, in percent. */
const MIN_SHARE = 10;

const isPanel = (value: unknown): value is DockPanel => DOCK_PANELS.includes(value as DockPanel);
const isGroup = (node: DockNode): node is DockGroup => typeof node !== "string";

/** The panels of a tree, in their order. */
export const panelsIn = (node: DockNode): DockPanel[] => (isGroup(node) ? node.parts.flatMap((part) => panelsIn(part.node)) : [node]);

/** Whether something that was stored is an arrangement with every panel once, and the script once or not at all. */
export function isDockTree(value: unknown): value is DockNode {
	const holds = (node: unknown): boolean => {
		if (isPanel(node)) return true;
		if (!node || typeof node !== "object") return false;
		const { row, parts } = node as Partial<DockGroup>;
		return typeof row === "boolean" && Array.isArray(parts) && parts.length > 1 && parts.every((part) => part && Number.isFinite(part.size) && part.size > 0 && holds(part.node));
	};
	if (!holds(value)) return false;
	const panels = panelsIn(value as DockNode);
	return ALWAYS.every((panel) => panels.includes(panel)) && new Set(panels).size === panels.length;
}

const group = (row: boolean, ...parts: [DockNode, number][]): DockGroup => ({ row, parts: parts.map(([node, size]) => ({ node, size })) });

/** The three arrangements the editor comes with, as a tree. */
export function treeOf(
	{ layout, panels, rightPanels, monitorPanels }: {
		layout: "classic" | "preview-right" | "monitors";
		panels: { tools: number; preview: number; properties: number };
		rightPanels: { preview: number; tools: number };
		monitorPanels: { properties: number; assets: number };
	},
	/** The height of the timeline, or of the row it is in. */
	timeline: number,
): DockGroup {
	if (layout === "monitors")
		return group(false,
			[group(true, ["properties", monitorPanels.properties], ["preview", 100 - monitorPanels.properties]), 100 - timeline],
			[group(true, ["assets", monitorPanels.assets], ["timeline", 100 - monitorPanels.assets]), timeline]);
	if (layout === "preview-right")
		return group(true,
			[group(false, [group(true, ["assets", rightPanels.tools], ["properties", 100 - rightPanels.tools]), 100 - timeline], ["timeline", timeline]), 100 - rightPanels.preview],
			["preview", rightPanels.preview]);
	return group(false, [group(true, ["assets", panels.tools], ["preview", panels.preview], ["properties", panels.properties]), 100 - timeline], ["timeline", timeline]);
}

/** Without groups of one, groups of the same direction in each other, and sizes that do not add up to 100. */
function tidy(node: DockNode): DockNode {
	if (!isGroup(node)) return node;
	const parts = node.parts.flatMap(({ node: inner, size }) => {
		const kept = tidy(inner);
		return isGroup(kept) && kept.row === node.row ? kept.parts.map((part) => ({ node: part.node, size: (part.size * size) / 100 })) : [{ node: kept, size }];
	});
	if (parts.length === 1) return parts[0].node;
	const all = parts.reduce((sum, { size }) => sum + size, 0);
	return { row: node.row, parts: parts.map((part) => ({ node: part.node, size: (part.size / all) * 100 })) };
}

const map = (node: DockNode, each: (panel: DockPanel) => DockNode | null): DockNode | null => {
	if (!isGroup(node)) return each(node);
	const parts = node.parts.flatMap(({ node: inner, size }) => {
		const kept = map(inner, each);
		return kept === null ? [] : [{ node: kept, size }];
	});
	return parts.length ? { row: node.row, parts } : null;
};

/** The arrangement after `panel` was let go on `onto`. The same one when nothing moves. */
export function movePanel(tree: DockNode, { panel, onto, side }: { panel: DockPanel; onto: DockPanel; side: DockSide }): DockNode {
	if (panel === onto) return tree;
	if (side === "middle") return map(tree, (one) => (one === panel ? onto : one === onto ? panel : one)) as DockNode;
	const rest = tidy(map(tree, (one) => (one === panel ? null : one)) as DockNode);
	const isFirst = side === "left" || side === "above";
	const beside = group(side === "left" || side === "right", [isFirst ? panel : onto, 50], [isFirst ? onto : panel, 50]);
	return tidy(map(rest, (one) => (one === onto ? beside : one)) as DockNode);
}

/** The same picture on the screen, with the script as a panel of its own: `share` percent of the preview's place, before the preview. */
export function withScript(tree: DockNode, { isBeside, share }: { isBeside: boolean; share: number }): DockNode {
	if (panelsIn(tree).includes("script")) return tree;
	return tidy(map(tree, (one) => (one === "preview" ? group(isBeside, ["script", share], ["preview", 100 - share]) : one)) as DockNode);
}

/** The sizes of all parts of a group while `hidden`, one of them, is closed: it keeps its share, the others divide the rest as `shown` says. */
export function sizesWithHidden({ parts }: DockGroup, shown: number[], hidden: DockPanel): number[] {
	const own = parts.find(({ node }) => node === hidden)?.size;
	if (own === undefined || shown.length !== parts.length - 1) return shown;
	const others = shown.map((size) => (size * (100 - own)) / 100);
	return parts.map(({ node }) => (node === hidden ? own : (others.shift() as number)));
}

/** The least size of a drawn part, in percent: with `hidden` closed the others are drawn larger, and must still fit when it opens. */
export function leastWithHidden({ parts }: DockGroup, hidden: DockPanel | null): number {
	const shown = parts.filter(({ node }) => node !== hidden);
	const room = shown.reduce((sum, { size }) => sum + size, 0);
	return Math.min((MIN_SHARE * 100) / room, 100 / shown.length);
}

/** The tree with other sizes in the group that `path` leads to. */
export function resizeAt(tree: DockNode, path: number[], sizes: number[]): DockNode {
	if (!isGroup(tree)) return tree;
	const [first, ...rest] = path;
	if (first === undefined) return sizes.length === tree.parts.length ? { row: tree.row, parts: tree.parts.map(({ node }, i) => ({ node, size: sizes[i] })) } : tree;
	return { row: tree.row, parts: tree.parts.map((part, i) => (i === first ? { ...part, node: resizeAt(part.node, rest, sizes) } : part)) };
}

/** The column in which the timeline has a height of its own: the path to it, and which of its parts holds the timeline. */
export function timelineColumn(tree: DockNode, path: number[] = []): { path: number[]; part: number } | null {
	if (!isGroup(tree)) return null;
	const part = tree.parts.findIndex(({ node }) => panelsIn(node).includes("timeline"));
	return part < 0 ? null : tree.row ? timelineColumn(tree.parts[part].node, [...path, part]) : { path, part };
}

/** The same arrangement with this height for the timeline; the others of its column share the rest as before. */
export function withTimeline(tree: DockNode, height: number): DockNode {
	const column = timelineColumn(tree);
	if (!column) return tree;
	const at = column.path.reduce<DockNode>((node, part) => (node as DockGroup).parts[part].node, tree) as DockGroup;
	const others = 100 - at.parts[column.part].size;
	return resizeAt(tree, column.path, at.parts.map(({ size }, i) => (i === column.part ? height : (size / others) * (100 - height))));
}

/** Pulled sizes of the timeline's column, with the height the timeline has in `tree`: the others keep their shares of the rest. */
export function besideTimeline(tree: DockNode, sizes: number[]): DockNode {
	const column = timelineColumn(tree);
	if (!column) return tree;
	const at = column.path.reduce<DockNode>((node, part) => (node as DockGroup).parts[part].node, tree) as DockGroup;
	return withTimeline(resizeAt(tree, column.path, sizes), at.parts[column.part].size);
}

/** What letting go at this point of a panel means: its outer quarter is beside it, the rest is its place. */
export function sideAt({ x, y }: { x: number; y: number }, rect: Rect): DockSide {
	const [across, down] = [(x - rect.left) / rect.width, (y - rect.top) / rect.height];
	const near = ([["left", across], ["right", 1 - across], ["above", down], ["below", 1 - down]] as [DockSide, number][]).sort((a, b) => a[1] - b[1])[0];
	return near[1] < 0.25 ? near[0] : "middle";
}

/** The part of a panel that is lit while another one is over it. */
export function landing(rect: Rect, side: DockSide): Rect {
	const { left, top, width, height } = rect;
	if (side === "left") return { left, top, width: width / 2, height };
	if (side === "right") return { left: left + width / 2, top, width: width / 2, height };
	if (side === "above") return { left, top, width, height: height / 2 };
	if (side === "below") return { left, top: top + height / 2, width, height: height / 2 };
	return rect;
}

/** The panel that is next to this one on the screen, for the arrow keys. */
export function neighborOf(rects: Partial<Record<DockPanel, Rect>>, panel: DockPanel, side: Exclude<DockSide, "middle">): DockPanel | null {
	const own = rects[panel];
	if (!own) return null;
	const shared = (from: number, length: number, otherFrom: number, otherLength: number) => Math.min(from + length, otherFrom + otherLength) - Math.max(from, otherFrom);
	const isAcross = side === "left" || side === "right";
	const found = DOCK_PANELS.flatMap((other) => {
		const rect = rects[other];
		if (other === panel || !rect) return [];
		const gap = side === "left" ? own.left - rect.left - rect.width : side === "right" ? rect.left - own.left - own.width : side === "above" ? own.top - rect.top - rect.height : rect.top - own.top - own.height;
		const overlap = isAcross ? shared(own.top, own.height, rect.top, rect.height) : shared(own.left, own.width, rect.left, rect.width);
		// Panels touch: a pixel or two of overlap is rounding.
		return gap >= -3 && overlap > 0 ? [{ other, gap, overlap }] : [];
	});
	return found.sort((a, b) => a.gap - b.gap || b.overlap - a.overlap)[0]?.other ?? null;
}
