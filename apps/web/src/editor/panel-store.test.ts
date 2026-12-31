import { describe, expect, test } from "bun:test";
import { PANEL_CONFIG } from "@/panels/layout";
import { EDITOR_STYLES } from "./editor-style";
import { createPanelStore, styleLayout } from "./panel-store";
import type { DockNode } from "./panel-tree";

function createPreferenceStorage() {
	const entries = new Map<string, string>();
	return {
		getItem: (key: string) => entries.get(key) ?? null,
		setItem: (key: string, value: string) => entries.set(key, value),
		removeItem: (key: string) => entries.delete(key),
	};
}

test("defaults to the classic layout with both sets of panel sizes", () => {
	const store = createPanelStore(createPreferenceStorage);
	expect(store.getState().layout).toBe("classic");
	expect(store.getState().panels).toEqual(PANEL_CONFIG.panels);
	expect(store.getState().rightPanels).toEqual(PANEL_CONFIG.rightPanels);
});

test("restores the layout choice and sizes independently on reload", () => {
	const storage = createPreferenceStorage();
	const store = createPanelStore(() => storage);
	const { setLayout, setPanels, setRightPanel } = store.getState();

	setPanels({ preview: 40, tools: 30, properties: 30 });
	setLayout("preview-right");
	setRightPanel({ panel: "preview", size: 37 });
	setRightPanel({ panel: "timeline", size: 42 });
	setLayout("classic");
	expect(store.getState().panels.preview).toBe(40);
	setLayout("preview-right");

	const restored = createPanelStore(() => storage).getState();
	expect(restored.layout).toBe("preview-right");
	expect(restored.rightPanels).toEqual({ preview: 37, tools: 50, timeline: 42 });
	expect(restored.panels).toEqual({
		...PANEL_CONFIG.panels,
		preview: 40,
		tools: 30,
		properties: 30,
	});
});

test("migrates the existing panel sizes to the classic layout", () => {
	const storage = createPreferenceStorage();
	const panels = { tools: 30, preview: 45, properties: 25, mainContent: 60, timeline: 40 };
	storage.setItem("panel-sizes", JSON.stringify({ version: 2, state: { panels } }));

	const store = createPanelStore(() => storage);
	expect(store.getState().layout).toBe("classic");
	expect(store.getState().panels).toEqual(panels);
	expect(store.getState().rightPanels).toEqual(PANEL_CONFIG.rightPanels);
});

test("migrates older preferences with flat panel sizes", () => {
	const storage = createPreferenceStorage();
	storage.setItem(
		"panel-sizes",
		JSON.stringify({ version: 1, state: { toolsPanel: 30, previewPanel: 45 } }),
	);

	const store = createPanelStore(() => storage);
	expect(store.getState().layout).toBe("classic");
	expect(store.getState().panels).toEqual({ ...PANEL_CONFIG.panels, tools: 30, preview: 45 });
});

describe("moved panels", () => {
	const places = (node: DockNode | null): unknown => (!node || typeof node === "string" ? node : node.parts.map((part) => places(part.node)));

	test("a moved panel stays where it is after a reload, with the sizes it was pulled to", () => {
		const storage = createPreferenceStorage();
		const store = createPanelStore(() => storage);
		const version = store.getState().layoutVersion;
		store.getState().moveDockPanel({ panel: "assets", onto: "properties", side: "middle", timeline: 40 });
		expect(places(store.getState().dock)).toEqual([["properties", "preview", "assets"], "timeline"]);
		expect(store.getState().layoutVersion).toBe(version + 1);
		// Pulling an edge makes no panel anew.
		store.getState().setDockSizes([0], [20, 50, 30]);
		expect(store.getState().layoutVersion).toBe(version + 1);
		const again = createPanelStore(() => storage).getState().dock;
		expect(again).toEqual(store.getState().dock);
		expect(typeof again === "object" && again?.parts.map((part) => part.size)).toEqual([60, 40]);
	});

	test("the first move of the script gives it a place of its own; other moves leave it with the preview", () => {
		const store = createPanelStore(createPreferenceStorage);
		store.getState().moveDockPanel({ panel: "assets", onto: "properties", side: "middle", timeline: 40 });
		expect(places(store.getState().dock)).toEqual([["properties", "preview", "assets"], "timeline"]);
		const script = { isBeside: false, share: 40 };
		const { layoutVersion } = store.getState();
		store.getState().moveDockPanel({ panel: "script", onto: "script", side: "middle", timeline: 40, script });
		expect(store.getState().layoutVersion).toBe(layoutVersion);
		store.getState().moveDockPanel({ panel: "script", onto: "assets", side: "below", timeline: 40, script });
		expect(places(store.getState().dock)).toEqual([["properties", "preview", ["assets", "script"]], "timeline"]);
		store.getState().resetStyleLayout();
		expect(store.getState().dock).toBeNull();
	});

	test("each style keeps its own, and Reset layout takes it back", () => {
		const store = createPanelStore(createPreferenceStorage);
		store.getState().moveDockPanel({ panel: "timeline", onto: "assets", side: "left", timeline: 40 });
		const moved = store.getState().dock;
		store.getState().switchStyleLayout("capcut");
		expect(store.getState().dock).toBeNull();
		store.getState().switchStyleLayout("bopcut");
		expect(store.getState().dock).toEqual(moved);
		store.getState().resetStyleLayout();
		expect(store.getState().dock).toBeNull();
		expect(store.getState().docks).toEqual({});
	});

	test("the button for the preview on the right goes there and back, with what was moved", () => {
		const storage = createPreferenceStorage();
		const store = createPanelStore(() => storage);
		store.getState().moveDockPanel({ panel: "timeline", onto: "assets", side: "left", timeline: 40 });
		const moved = store.getState().dock;
		store.getState().setLayout("preview-right");
		expect(store.getState().dock).toBeNull();
		const again = createPanelStore(() => storage);
		again.getState().setLayout("classic");
		expect(again.getState().dock).toEqual(moved);
	});

	test("a damaged arrangement is not taken: a panel would be missing", () => {
		const storage = createPreferenceStorage();
		const half = { row: true, parts: [{ node: "assets", size: 50 }, { node: "preview", size: 50 }] };
		storage.setItem("panel-sizes", JSON.stringify({ version: 3, state: { layout: "monitors", dock: half, docks: { classic: half }, styleLayouts: { capcut: { ...styleLayout("capcut"), dock: half } } } }));
		const store = createPanelStore(() => storage);
		const { dock, docks, layout } = store.getState();
		expect(dock).toBeNull();
		expect(docks).toEqual({});
		expect(layout).toBe("monitors");
		store.getState().switchStyleLayout("capcut");
		expect(store.getState().dock).toBeNull();
	});
});

describe("editor styles", () => {
	test("a style puts its arrangement in place, and the one left comes back on return, after a reload too", () => {
		const storage = createPreferenceStorage();
		const store = createPanelStore(() => storage);
		store.getState().setPanels({ tools: 32, preview: 40, properties: 28 });
		store.getState().switchStyleLayout("premiere");
		expect(store.getState().style).toBe("premiere");
		expect(store.getState().layout).toBe("monitors");
		expect(store.getState().monitorPanels).toEqual(PANEL_CONFIG.monitorPanels);
		expect(store.getState().layoutVersion).toBe(1);
		store.getState().setMonitorPanels({ assets: 25 });

		store.getState().switchStyleLayout("bopcut");
		expect(store.getState().layout).toBe("classic");
		expect(store.getState().panels).toEqual({ ...PANEL_CONFIG.panels, tools: 32, preview: 40, properties: 28 });
		expect(store.getState().layoutVersion).toBe(2);

		const restored = createPanelStore(() => storage);
		expect(restored.getState().layoutVersion).toBe(0);
		expect(restored.getState().style).toBe("bopcut");
		restored.getState().switchStyleLayout("premiere");
		expect(restored.getState().monitorPanels).toEqual({ ...PANEL_CONFIG.monitorPanels, assets: 25 });
	});

	test("Reset layout gives the style its own arrangement again", () => {
		const store = createPanelStore(createPreferenceStorage);
		store.getState().switchStyleLayout("capcut");
		expect(store.getState().panels).toEqual(styleLayout("capcut").panels);
		store.getState().setPanels({ tools: 35, preview: 40, properties: 25 });
		store.getState().setLayout("preview-right");
		store.getState().setEditingTimeline({ layout: "right", size: 70 });
		store.getState().resetStyleLayout();
		const { layout, panels, rightPanels, monitorPanels, editingTimeline, dock, docks, style } = store.getState();
		expect({ layout, panels, rightPanels, monitorPanels, editingTimeline, dock, docks }).toEqual(styleLayout("capcut"));
		expect(style).toBe("capcut");
		expect(store.getState().layoutVersion).toBe(2);
	});

	test("the style in place changes nothing", () => {
		const store = createPanelStore(createPreferenceStorage);
		store.getState().setPanels({ tools: 30, preview: 45, properties: 25 });
		store.getState().switchStyleLayout("bopcut");
		expect(store.getState().panels.tools).toBe(30);
		expect(store.getState().layoutVersion).toBe(0);
		expect(store.getState().styleLayouts).toEqual({});
	});

	test.each([...EDITOR_STYLES])("%s's panels fill each row within the editor's size limits", (style) => {
		const { panels, monitorPanels } = styleLayout(style);
		expect(panels.tools + panels.preview + panels.properties).toBe(100);
		expect(panels.mainContent + panels.timeline).toBe(100);
		// The classic layout's limits: tools and properties 15-40, preview at least 30, top 30-85.
		for (const side of [panels.tools, panels.properties]) expect(side >= 15 && side <= 40).toBe(true);
		expect(panels.preview).toBeGreaterThanOrEqual(30);
		expect(panels.mainContent >= 30 && panels.mainContent <= 85).toBe(true);
		// The monitors layout's: top 30-75, properties 20-60 (preview at least 40), assets 15-45.
		expect(monitorPanels.top >= 30 && monitorPanels.top <= 75).toBe(true);
		expect(monitorPanels.properties >= 20 && monitorPanels.properties <= 60).toBe(true);
		expect(monitorPanels.assets >= 15 && monitorPanels.assets <= 45).toBe(true);
	});

	test("the style the panels are arranged for is kept, so the arrangement left is saved under it", () => {
		const storage = createPreferenceStorage();
		const store = createPanelStore(() => storage);
		store.getState().switchStyleLayout("premiere");
		store.getState().setMonitorPanels({ assets: 20 });
		// Another tab chose CapCut since: the reload still knows these panels are Premiere's.
		const reloaded = createPanelStore(() => storage);
		reloaded.getState().switchStyleLayout("capcut");
		expect(reloaded.getState().styleLayouts.premiere?.monitorPanels.assets).toBe(20);
		expect(reloaded.getState().styleLayouts.bopcut?.layout).toBe("classic");
	});

	test("panel sizes saved before editor styles keep their layout, with the default arrangement for the rest", () => {
		const storage = createPreferenceStorage();
		const panels = { tools: 30, preview: 45, properties: 25, mainContent: 60, timeline: 40 };
		storage.setItem("panel-sizes", JSON.stringify({
			version: 3,
			state: { layout: "preview-right", panels, rightPanels: PANEL_CONFIG.rightPanels, editingTimeline: {} },
		}));
		const store = createPanelStore(() => storage);
		expect(store.getState().layout).toBe("preview-right");
		expect(store.getState().panels).toEqual(panels);
		expect(store.getState().monitorPanels).toEqual(PANEL_CONFIG.monitorPanels);
		expect(store.getState().styleLayouts).toEqual({});
	});
});
