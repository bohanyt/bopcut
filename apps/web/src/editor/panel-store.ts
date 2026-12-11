import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import { PANEL_CONFIG } from "@/panels/layout";
import type { EditorStyle } from "./editor-style";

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
	/** The arrangement each other editor style had when the person left it, back when they return to it. */
	styleLayouts: Partial<Record<EditorStyle, PanelPreferences>>;
	/** Puts the next style's arrangement in place and keeps the one being left. */
	switchStyleLayout: (args: { from: EditorStyle; to: EditorStyle }) => void;
	/** The style's own arrangement again, as it first came. */
	resetStyleLayout: (style: EditorStyle) => void;
	/**
	 * Changes when a whole arrangement is put in place. The panel groups read their sizes when they
	 * mount, so the editor remounts them with this as their key. Not kept across reloads.
	 */
	layoutVersion: number;
}

type PanelPreferences = Pick<PanelState, "layout" | "panels" | "rightPanels" | "monitorPanels" | "editingTimeline">;

/**
 * How each editor style arranges the panels. Premiere Pro's Editing workspace has its monitors on top
 * and the Project panel beside the timeline; After Effects, Filmora and CapCut have the media on the
 * left, the viewer in the middle, the settings on the right and the timeline across the bottom, each
 * with its own proportions.
 */
const STYLE_LAYOUTS: Record<EditorStyle, Pick<PanelPreferences, "layout"> & { panels?: PanelSizes }> = {
	bopcut: { layout: "classic" },
	premiere: { layout: "monitors" },
	"after-effects": { layout: "classic", panels: { tools: 20, preview: 58, properties: 22, mainContent: 60, timeline: 40 } },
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
	};
}

const preferencesOf = (state: PanelPreferences): PanelPreferences => ({
	layout: state.layout,
	panels: state.panels,
	rightPanels: state.rightPanels,
	monitorPanels: state.monitorPanels,
	editingTimeline: state.editingTimeline,
});

/** The timeline height of Editing projects the first time one opens: footage work needs room. */
export const EDITING_TIMELINE_SIZE = 62;
type LayoutKey = "classic" | "right" | "monitors";

export const createPanelStore = (
	getStorage: () => StateStorage = () => window.localStorage,
) => create<PanelState>()(
	persist(
		(set) => ({
			...PANEL_CONFIG,
			layout: "classic",
			editingTimeline: {},
			styleLayouts: {},
			layoutVersion: 0,
			setMonitorPanels: (sizes) =>
				set((state) => ({ monitorPanels: { ...state.monitorPanels, ...sizes } })),
			switchStyleLayout: ({ from, to }) =>
				set((state) => {
					if (from === to) return {};
					const { [to]: kept, ...styleLayouts } = { ...state.styleLayouts, [from]: preferencesOf(state) };
					return {
						...styleLayout(to),
						...kept,
						styleLayouts,
						layoutVersion: state.layoutVersion + 1,
					};
				}),
			resetStyleLayout: (style) =>
				set((state) => {
					const { [style]: _dropped, ...styleLayouts } = state.styleLayouts;
					return { ...styleLayout(style), styleLayouts, layoutVersion: state.layoutVersion + 1 };
				}),
			setEditingTimeline: ({ layout, size }) =>
				set((state) => ({ editingTimeline: { ...state.editingTimeline, [layout]: size } })),
			setLayout: (layout) => set({ layout }),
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
			resetPanels: () => set({ ...PANEL_CONFIG }),
		}),
		{
			name: "panel-sizes",
			storage: createJSONStorage<PanelPreferences & Pick<PanelState, "styleLayouts">>(getStorage),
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

				const defaults = { ...PANEL_CONFIG, layout: "classic" as const, editingTimeline: {}, styleLayouts: {} };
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
			partialize: (state) => ({
				...preferencesOf(state),
				styleLayouts: state.styleLayouts,
			}),
		},
	),
);

export const usePanelStore = createPanelStore();
