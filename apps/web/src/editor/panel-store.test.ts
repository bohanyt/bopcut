import { describe, expect, test } from "bun:test";
import { PANEL_CONFIG } from "@/panels/layout";
import { EDITOR_STYLES } from "./editor-style";
import { createPanelStore, styleLayout } from "./panel-store";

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

describe("editor styles", () => {
	test("a style puts its arrangement in place, and the one left comes back on return, after a reload too", () => {
		const storage = createPreferenceStorage();
		const store = createPanelStore(() => storage);
		store.getState().setPanels({ tools: 32, preview: 40, properties: 28 });
		store.getState().switchStyleLayout({ from: "bopcut", to: "premiere" });
		expect(store.getState().layout).toBe("monitors");
		expect(store.getState().monitorPanels).toEqual(PANEL_CONFIG.monitorPanels);
		expect(store.getState().layoutVersion).toBe(1);
		store.getState().setMonitorPanels({ assets: 25 });

		store.getState().switchStyleLayout({ from: "premiere", to: "bopcut" });
		expect(store.getState().layout).toBe("classic");
		expect(store.getState().panels).toEqual({ ...PANEL_CONFIG.panels, tools: 32, preview: 40, properties: 28 });
		expect(store.getState().layoutVersion).toBe(2);

		const restored = createPanelStore(() => storage);
		expect(restored.getState().layoutVersion).toBe(0);
		restored.getState().switchStyleLayout({ from: "bopcut", to: "premiere" });
		expect(restored.getState().monitorPanels).toEqual({ ...PANEL_CONFIG.monitorPanels, assets: 25 });
	});

	test("Reset layout gives the style its own arrangement again", () => {
		const store = createPanelStore(createPreferenceStorage);
		store.getState().switchStyleLayout({ from: "bopcut", to: "capcut" });
		expect(store.getState().panels).toEqual(styleLayout("capcut").panels);
		store.getState().setPanels({ tools: 35, preview: 40, properties: 25 });
		store.getState().setLayout("preview-right");
		store.getState().setEditingTimeline({ layout: "right", size: 70 });
		store.getState().resetStyleLayout("capcut");
		expect(store.getState()).toMatchObject(styleLayout("capcut"));
		expect(store.getState().layoutVersion).toBe(2);
	});

	test("choosing the style in use changes nothing", () => {
		const store = createPanelStore(createPreferenceStorage);
		store.getState().setPanels({ tools: 30, preview: 45, properties: 25 });
		store.getState().switchStyleLayout({ from: "filmora", to: "filmora" });
		expect(store.getState().panels.tools).toBe(30);
		expect(store.getState().layoutVersion).toBe(0);
		expect(store.getState().styleLayouts).toEqual({});
	});

	test.each([...EDITOR_STYLES])("%s's panels fill each row", (style) => {
		const { panels, monitorPanels } = styleLayout(style);
		expect(panels.tools + panels.preview + panels.properties).toBe(100);
		expect(panels.mainContent + panels.timeline).toBe(100);
		expect(monitorPanels.top).toBeLessThan(100);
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
