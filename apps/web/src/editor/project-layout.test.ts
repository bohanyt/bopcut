import { afterEach, describe, expect, test } from "bun:test";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { useScriptPanel } from "@/recording/script-store";
import { layoutKey, openProjectLayout, parseLayout, startLayout } from "./project-layout";

function memoryStorage() {
	const items = new Map<string, string>();
	let writes = 0;
	return {
		getItem: (key: string) => items.get(key) ?? null,
		setItem: (key: string, value: string) => {
			writes += 1;
			items.set(key, value);
		},
		items,
		writes: () => writes,
	};
}

const now = () => ({ tab: useAssetsPanelStore.getState().activeTab, script: useScriptPanel.getState().open });

const scriptPanel = useScriptPanel.getState();
afterEach(() => {
	useAssetsPanelStore.getState().setActiveTab("media");
	useScriptPanel.setState(scriptPanel, true);
});

describe("where a project opens", () => {
	test("the first time, where its pipeline starts", () => {
		expect(startLayout("editing")).toEqual({ tab: "media", script: false });
		// The Script panel waits until the person opens it: a new project shows its preview.
		expect(startLayout("creating")).toEqual({ tab: "brief", script: false });
		expect(startLayout(null)).toEqual({ tab: "media", script: false });
		expect(startLayout("generating")).toEqual({ tab: "media", script: false });
	});

	test("then as the person left it, per project", () => {
		const storage = memoryStorage();
		let close = openProjectLayout("made", "creating", storage);
		expect(now()).toEqual({ tab: "brief", script: false });
		expect(storage.writes()).toBe(0);
		// The person opens the Script panel there.
		useScriptPanel.setState({ open: true });
		expect(storage.writes()).toBe(1);
		// Unrelated changes to the Script panel (the line being read) write nothing.
		useScriptPanel.setState({ current: 3 });
		expect(storage.writes()).toBe(1);
		useAssetsPanelStore.getState().setActiveTab("sounds");
		close();

		close = openProjectLayout("cut", "editing", storage);
		expect(now()).toEqual({ tab: "media", script: false });
		useScriptPanel.setState({ open: true });
		close();
		// Once closed, changes are no longer remembered for that project.
		useAssetsPanelStore.getState().setActiveTab("text");

		close = openProjectLayout("made", "creating", storage);
		expect(now()).toEqual({ tab: "sounds", script: true });
		close();
		close = openProjectLayout("cut", "editing", storage);
		expect(now()).toEqual({ tab: "media", script: true });
		close();
		expect(JSON.parse(storage.items.get(layoutKey("cut"))!)).toEqual({ tab: "media", script: true });
	});

	test("a stored value that is not a layout, or no storage, falls back to the pipeline's start", () => {
		expect(parseLayout(null)).toBeNull();
		expect(parseLayout("{")).toBeNull();
		expect(parseLayout(JSON.stringify({ tab: "gone", script: true }))).toBeNull();
		expect(parseLayout(JSON.stringify({ tab: "brief", script: "yes" }))).toBeNull();
		const storage = memoryStorage();
		storage.items.set(layoutKey("p"), "not json");
		openProjectLayout("p", "creating", storage)();
		expect(now()).toEqual({ tab: "brief", script: false });
		const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
		const close = openProjectLayout("q", "editing", broken);
		expect(now()).toEqual({ tab: "media", script: false });
		expect(() => useAssetsPanelStore.getState().setActiveTab("text")).not.toThrow();
		close();
		openProjectLayout("r", "editing", null)();
		expect(now()).toEqual({ tab: "media", script: false });
	});
});
