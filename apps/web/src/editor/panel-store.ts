import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import { PANEL_CONFIG } from "@/panels/layout";
import { useLayoutEffect } from "react";
import type { EditorStyle } from "./editor-style";
import { besideTimeline, type DockNode, type DockPanel, type DockSide, isDockTree, movePanel, resizeAt, treeOf, withScript } from "./panel-tree";

export interface PanelSizes {
	tools: number;
	preview: number;
	properties: number;
	mainContent: number;
	timeline: number;
}

export type PanelId = keyof PanelSizes;
export type EditorPanelLayout = "classic" | "preview-right" | "monitors";
type RightPanelSizes = Record<keyof typeof PANEL_CONFIG.rightPanels, number>;
type MonitorPanelSizes = Record<keyof typeof PANEL_CONFIG.monitorPanels, number>;

interface PanelState {
	layout: EditorPanelLayout;
	panels: PanelSizes;
	rightPanels: RightPanelSizes;
	setLayout: (layout: EditorPanelLayout) => void;
	setRightPanel: (args: { panel: keyof RightPanelSizes; size: number }) => void;
	setPanel: (args: { panel: PanelId; size: number }) => void;
	setPanels: (sizes: Partial<PanelSizes>) => void;
	resetPanels: () => void;
	/** Editing projects keep their own timeline height per layout; other projects share `panels`. */
	editingTimeline: Partial<Record<LayoutKey, number>>;
	setEditingTimeline: (args: { layout: LayoutKey; size: number }) => void;
	monitorPanels: MonitorPanelSizes;
	setMonitorPanels: (sizes: Partial<MonitorPanelSizes>) => void;
	/** The arrangement a person made by moving a panel, or null for the one of `layout`. */
	dock: DockNode | null;
	/** What was moved in the other ready arrangements, back when the person returns to one. */
	docks: Partial<Record<EditorPanelLayout, DockNode | null>>;
	/**
	 * Moves a panel to the place of another one, or beside it. `timeline` is the height the timeline has now,
	 * `script` how the script stands in the preview's place, when this move gives it a place of its own.
	 */
	moveDockPanel: (args: { panel: DockPanel; onto: DockPanel; side: DockSide; timeline: number; script?: { isBeside: boolean; share: number } }) => void;
	/** The sizes of the group of `dock` that `path` leads to. */
	setDockSizes: (path: number[], sizes: number[]) => void;
	/** Those of the column the timeline is in, pulled where the timeline has a height of its own: that one is kept apart. */
	setSizesBesideTimeline: (sizes: number[]) => void;
	/**
	 * The editor style the panels are arranged for. Kept here, not only in the style's cookie: the
	 * arrangement being left is saved under it even when the cookie changed elsewhere (another tab).
	 */
	style: EditorStyle;
	/** The arrangement each other editor style had when the person left it, back when they return to it. */
	styleLayouts: Partial<Record<EditorStyle, PanelPreferences>>;
	/** Puts the style's arrangement in place and keeps the one being left. Nothing for the style in place. */
	switchStyleLayout: (style: EditorStyle) => void;
	/** The current style's own arrangement again, as it first came. */
	resetStyleLayout: () => void;
	/**
	 * Changes when a whole arrangement is put in place. The panel groups read their sizes when they
	 * mount, so the editor remounts them with this as their key. Not kept across reloads.
	 */
	layoutVersion: number;
}

type PanelPreferences = Pick<PanelState, "layout" | "panels" | "rightPanels" | "monitorPanels" | "editingTimeline" | "dock" | "docks">;

/**
 * How each editor style arranges the panels. Premiere Pro's Editing workspace has its monitors on top
 * and the Project panel beside the timeline; After Effects, DaVinci Resolve, Filmora and CapCut have the media on the
 * left, the viewer in the middle, the settings on the right and the timeline across the bottom, each
 * with its own proportions.
 */
const STYLE_LAYOUTS: Record<EditorStyle, Pick<PanelPreferences, "layout"> & { panels?: PanelSizes }> = {
	bopcut: { layout: "classic" },
	premiere: { layout: "monitors" },
	"after-effects": { layout: "classic", panels: { tools: 20, preview: 58, properties: 22, mainContent: 60, timeline: 40 } },
	resolve: { layout: "classic", panels: { tools: 24, preview: 52, properties: 24, mainContent: 52, timeline: 48 } },
	filmora: { layout: "classic", panels: { tools: 30, preview: 45, properties: 25, mainContent: 55, timeline: 45 } },
	capcut: { layout: "classic", panels: { tools: 26, preview: 48, properties: 26, mainContent: 55, timeline: 45 } },
};

/** The arrangement a style starts with. */
export function styleLayout(style: EditorStyle): PanelPreferences {
	const { layout, panels } = STYLE_LAYOUTS[style];
	return {
		layout,
		panels: { ...(panels ?? PANEL_CONFIG.panels) },
		rightPanels: { ...PANEL_CONFIG.rightPanels },
		monitorPanels: { ...PANEL_CONFIG.monitorPanels },
		editingTimeline: {},
		dock: null,
		docks: {},
	};
}

const preferencesOf = (state: PanelPreferences): PanelPreferences => ({
	layout: state.layout,
	panels: state.panels,
	rightPanels: state.rightPanels,
	monitorPanels: state.monitorPanels,
	editingTimeline: state.editingTimeline,
	dock: state.dock,
	docks: state.docks,
});

/** Stored preferences without an arrangement that would leave a panel out: then the ready one counts. */
const whole = <T extends Partial<PanelPreferences>>(kept: T): T => ({
	...kept,
	dock: isDockTree(kept.dock) ? kept.dock : null,
	docks: Object.fromEntries(Object.entries(kept.docks ?? {}).filter(([, dock]) => isDockTree(dock))),
});

/**
 * The timeline height (%) of Editing projects the first time one opens: footage work needs room. On a small
 * laptop screen half is enough for its tracks, and more would leave the picture and the media too little.
 */
export const editingTimelineSize = (windowHeight = window.innerHeight) => (windowHeight < 860 ? 50 : 62);
type LayoutKey = "classic" | "right" | "monitors";

export const createPanelStore = (
	getStorage: () => StateStorage = () => window.localStorage,
) => create<PanelState>()(
	persist(
		(set) => ({
			...PANEL_CONFIG,
			layout: "classic",
			editingTimeline: {},
			dock: null,
			docks: {},
			moveDockPanel: ({ timeline, script, ...move }) =>
				set((state) => {
					const now = state.dock ?? treeOf(state, timeline);
					const from = script ? withScript(now, script) : now;
					const dock = movePanel(from, move);
					return dock === from ? {} : { dock, layoutVersion: state.layoutVersion + 1 };
				}),
			setSizesBesideTimeline: (sizes) => set((state) => (state.dock ? { dock: besideTimeline(state.dock, sizes) } : {})),
			setDockSizes: (path, sizes) => set((state) => (state.dock ? { dock: resizeAt(state.dock, path, sizes) } : {})),
			style: "bopcut",
			styleLayouts: {},
			layoutVersion: 0,
			setMonitorPanels: (sizes) =>
				set((state) => ({ monitorPanels: { ...state.monitorPanels, ...sizes } })),
			switchStyleLayout: (to) =>
				set((state) => {
					if (state.style === to) return {};
					const { [to]: kept, ...styleLayouts } = { ...state.styleLayouts, [state.style]: preferencesOf(state) };
					return {
						...styleLayout(to),
						...kept,
						style: to,
						styleLayouts,
						layoutVersion: state.layoutVersion + 1,
					};
				}),
			resetStyleLayout: () =>
				set((state) => {
					const { [state.style]: _dropped, ...styleLayouts } = state.styleLayouts;
					return { ...styleLayout(state.style), styleLayouts, layoutVersion: state.layoutVersion + 1 };
				}),
			setEditingTimeline: ({ layout, size }) =>
				set((state) => ({ editingTimeline: { ...state.editingTimeline, [layout]: size } })),
			// Each ready arrangement keeps what was moved in it: the button for the preview on the right goes there and back.
			setLayout: (layout) =>
				set((state) => {
					if (state.layout === layout) return {};
					const dock = state.docks[layout] ?? null;
					// From one moved arrangement to another the groups are the same component: they read their sizes anew.
					return { layout, dock, docks: { ...state.docks, [state.layout]: state.dock }, layoutVersion: state.layoutVersion + (dock && state.dock ? 1 : 0) };
				}),
			setRightPanel: ({ panel, size }) =>
				set((state) => ({
					rightPanels: { ...state.rightPanels, [panel]: size },
				})),
			setPanel: ({ panel, size }) =>
				set((state) => ({
					panels: {
						...state.panels,
						[panel]: size,
					},
				})),
			setPanels: (sizes) =>
				set((state) => ({
					panels: {
						...state.panels,
						...sizes,
					},
				})),
			resetPanels: () => set({ ...PANEL_CONFIG, dock: null, docks: {} }),
		}),
		{
			name: "panel-sizes",
			storage: createJSONStorage<PanelPreferences & Pick<PanelState, "style" | "styleLayouts">>(getStorage),
			version: 3,
			migrate: (persistedState) => {
				const state = persistedState as
					| {
							panels?: Partial<PanelSizes> | null;
							toolsPanel?: number;
							previewPanel?: number;
							propertiesPanel?: number;
							mainContent?: number;
							timeline?: number;
							tools?: number;
							preview?: number;
							properties?: number;
					  }
					| undefined
					| null;

				const defaults = { ...PANEL_CONFIG, layout: "classic" as const, editingTimeline: {}, dock: null, docks: {}, style: "bopcut" as const, styleLayouts: {} };
				if (!state) return defaults;

				if (state.panels && typeof state.panels === "object") {
					return {
						...defaults,
						panels: {
							...PANEL_CONFIG.panels,
							...state.panels,
						},
					};
				}

				return {
					...defaults,
					panels: {
						tools: state.tools ?? state.toolsPanel ?? PANEL_CONFIG.panels.tools,
						preview:
							state.preview ??
							state.previewPanel ??
							PANEL_CONFIG.panels.preview,
						properties:
							state.properties ??
							state.propertiesPanel ??
							PANEL_CONFIG.panels.properties,
						mainContent: state.mainContent ?? PANEL_CONFIG.panels.mainContent,
						timeline: state.timeline ?? PANEL_CONFIG.panels.timeline,
					},
				};
			},
			// A damaged arrangement would leave a panel out: then the one of the layout counts.
			merge: (stored, current) => {
				const kept = (stored ?? {}) as Partial<PanelState>;
				const styleLayouts = Object.fromEntries(Object.entries(kept.styleLayouts ?? {}).map(([style, layout]) => [style, layout && whole(layout)]));
				return { ...current, ...whole(kept), styleLayouts };
			},
			partialize: (state) => ({
				...preferencesOf(state),
				style: state.style,
				styleLayouts: state.styleLayouts,
			}),
		},
	),
);

export const usePanelStore = createPanelStore();

/**
 * The panels follow the chosen editor style: a new choice puts its arrangement in place, and so does
 * opening the editor with a style chosen in another tab since the panels were last arranged.
 */
export function useStyleLayout(style: EditorStyle) {
	useLayoutEffect(() => usePanelStore.getState().switchStyleLayout(style), [style]);
}
