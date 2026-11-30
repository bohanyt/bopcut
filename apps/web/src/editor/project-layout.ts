// Where a project opens. The first time, where its pipeline starts: Editing on the media (an empty bin
// offers to drop recordings or bring them from a link), Creating on the Brief. The Script panel stays
// closed until the person opens it (from the timeline toolbar), so a new project shows its preview.
// After that, the left panel's tab and the Script panel as the person left them in that project, kept
// in this browser. Written only when one of the two changes.
import { useEffect } from "react";
import { TAB_KEYS, type Tab, useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { type ProjectMode, isProjectMode } from "@/project/types";
import { useScriptPanel } from "@/recording/script-store";
import { useEditor } from "./use-editor";

export type ProjectLayout = { tab: Tab; script: boolean };
type LayoutStorage = Pick<Storage, "getItem" | "setItem">;

export const layoutKey = (projectId: string) => `bopcut.layout.${projectId}`;

export function startLayout(mode: ProjectMode | null | undefined): ProjectLayout {
	return mode === "creating" ? { tab: "brief", script: false } : { tab: "media", script: false };
}

/** A stored layout, or null when there is none or it is not one (an old tab name, a broken value). */
export function parseLayout(text: string | null): ProjectLayout | null {
	try {
		const value = JSON.parse(text ?? "null") as Partial<ProjectLayout> | null;
		if (value && (TAB_KEYS as readonly string[]).includes(value.tab as string) && typeof value.script === "boolean") return { tab: value.tab as Tab, script: value.script };
	} catch {
		// Not a layout: the pipeline's start is used.
	}
	return null;
}

function browserStorage(): LayoutStorage | null {
	try {
		return globalThis.localStorage ?? null;
	} catch {
		return null;
	}
}

/**
 * Puts the left panel and the Script panel where `projectId` was left (or where its pipeline starts),
 * then remembers what the person changes until the returned function is called.
 */
export function openProjectLayout(projectId: string, mode: ProjectMode | null, storage: LayoutStorage | null = browserStorage()): () => void {
	let stored: ProjectLayout | null = null;
	try {
		stored = parseLayout(storage?.getItem(layoutKey(projectId)) ?? null);
	} catch {
		// Storage off (a private window): the pipeline's start is used.
	}
	const layout = stored ?? startLayout(mode);
	useAssetsPanelStore.getState().setActiveTab(layout.tab);
	useScriptPanel.setState({ open: layout.script });
	let last = JSON.stringify(layout);
	const remember = () => {
		const next: ProjectLayout = { tab: useAssetsPanelStore.getState().activeTab, script: useScriptPanel.getState().open };
		const text = JSON.stringify(next);
		if (text === last) return;
		last = text;
		try {
			storage?.setItem(layoutKey(projectId), text);
		} catch {
			// Full or off: the layout is only kept for this visit.
		}
	};
	const offTab = useAssetsPanelStore.subscribe(remember);
	const offScript = useScriptPanel.subscribe(remember);
	return () => {
		offTab();
		offScript();
	};
}

/** Opens each project where the person left it, or where its pipeline starts, and remembers changes. */
export function useProjectLayout() {
	// A pair, so the editor's shallow comparison keeps it from changing on every update.
	const [projectId, mode] = useEditor((editor) => {
		const active = editor.project.getActiveOrNull();
		return [active?.metadata.id ?? null, active?.metadata.mode ?? null] as const;
	});
	useEffect(() => {
		if (!projectId) return;
		return openProjectLayout(projectId, isProjectMode(mode) ? mode : null);
	}, [projectId, mode]);
}
