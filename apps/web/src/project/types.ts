import type { FrameRate } from "opencut-wasm";
import type { TScene } from "@/timeline/types";
import type { MediaTime } from "@/wasm";

/** What a project is for. It directs the agents that work on it (AGENT.md, *Work modes*). */
export const PROJECT_MODES = ["editing", "creating", "generating"] as const;
export type ProjectMode = (typeof PROJECT_MODES)[number];
export const isProjectMode = (value: unknown): value is ProjectMode =>
	PROJECT_MODES.includes(value as ProjectMode);

export type TBackground =
	| {
			type: "color";
			color: string;
	  }
	| {
			type: "blur";
			blurIntensity: number;
	  };

export interface TCanvasSize {
	width: number;
	height: number;
}

export interface TProjectMetadata {
	id: string;
	name: string;
	/** Unset on projects made before modes, and when the person leaves it open. */
	mode?: ProjectMode;
	/** Still has the name it was given when made: its first media names it (#1736). A rename clears it. */
	autoNamed?: true;
	/** Has a 3D scene. Read from its scenes for the project list; not part of the project's file. */
	has3dScene?: true;
	thumbnail?: string;
	duration: MediaTime;
	createdAt: Date;
	updatedAt: Date;
}

export interface TProjectSettings {
	fps: FrameRate;
	canvasSize: TCanvasSize;
	canvasSizeMode?: "preset" | "custom";
	lastCustomCanvasSize?: TCanvasSize | null;
	originalCanvasSize?: TCanvasSize | null;
	/**
	 * The person (or a bundle) picked the project's frame. The first clip on an empty timeline then keeps
	 * it instead of sizing the canvas to itself (commands/timeline/element/insert-element.ts).
	 */
	canvasSizeChosen?: boolean;
	/** Made with the gaps that edits leave on Main closed by themselves; the toolbar's ripple button turns that off and on (timeline/ripple-mode.ts). */
	ripplesMain?: boolean;
	background: TBackground;
	/** Motion blur of the clips that have it on: how long the shutter is open, in degrees of the frame (rendering/motion-blur.ts); 180 when unset. */
	shutterAngle?: number;
}

/** What a timeline is drawn with, besides its scenes. */
export type FrameSettings = Pick<TProjectSettings, "canvasSize" | "background" | "fps" | "shutterAngle">;

export interface TTimelineViewState {
	zoomLevel: number;
	scrollLeft: number;
	playheadTime: MediaTime;
}

export interface TProject {
	metadata: TProjectMetadata;
	scenes: TScene[];
	currentSceneId: string;
	settings: TProjectSettings;
	version: number;
	timelineViewState?: TTimelineViewState;
}

export type TProjectSortKey = "createdAt" | "updatedAt" | "name" | "duration";
export type TSortOrder = "asc" | "desc";
export type TProjectSortOption = `${TProjectSortKey}-${TSortOrder}`;
