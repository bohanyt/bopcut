/**
 * Roll, slip and slide in the editor: the tool that is on, the cut the arrows move, and what the panel
 * beside the row shows. Nothing is saved, and nothing here changes while nobody uses them.
 */
import { create } from "zustand";
import type { FineTrim, FineTrimKind, FineTrimRefusal, FineTrimResult } from "@/timeline/fine-trim";

/** A place on screen (client px): the row an edit is on, and where along it the person is looking. */
export interface FineTrimPlace {
	x: number;
	top: number;
	bottom: number;
}

/** The cut between two touching clips, by the clips' ids. */
export interface PickedCut {
	trackId: string;
	before: string;
	after: string;
}

/** An edit being dragged, or one the arrows just made. */
export interface FineTrimView {
	trim: FineTrim;
	result: FineTrimResult;
	place: FineTrimPlace;
	byKeys: boolean;
}

/** Why an edit did not start: the core's refusals, or several clips selected where the arrows need one. */
export interface FineTrimNotice {
	kind: FineTrimKind;
	reason: Extract<FineTrimRefusal["refused"], "no-neighbour" | "no-recording"> | "one-clip";
	place: FineTrimPlace;
}

interface FineTrimStore {
	/** Null: the normal pointer. */
	tool: FineTrimKind | null;
	picked: PickedCut | null;
	view: FineTrimView | null;
	notice: FineTrimNotice | null;
}

const IDLE: FineTrimStore = { tool: null, picked: null, view: null, notice: null };

export const useFineTrimStore = create<FineTrimStore>()(() => IDLE);

/** How long the panel stays (ms) after an arrow key, and after a refusal (long enough to read it). */
export const FINE_TRIM_SHOWN_MS = { keys: 1500, notice: 6000 };

let hideTimer: ReturnType<typeof setTimeout> | undefined;

function hideAfter(ms: number): void {
	clearTimeout(hideTimer);
	hideTimer = setTimeout(hideFineTrim, ms);
}

/** Turns a tool on, or the one that is on off again (`null`: the normal pointer). */
export function setFineTrimTool(tool: FineTrimKind | null): void {
	const { tool: current } = useFineTrimStore.getState();
	const next = tool === current ? null : tool;
	if (next === current) return;
	// A picked cut belongs to rolling: with Slip or Slide on, the arrows move the clip.
	useFineTrimStore.setState({ tool: next, notice: null, ...(next !== "roll" && { picked: null }) });
}

export function pickCut(cut: PickedCut | null): void {
	const { picked } = useFineTrimStore.getState();
	if (picked === cut || (picked && cut && picked.before === cut.before && picked.after === cut.after)) return;
	useFineTrimStore.setState({ picked: cut });
}

export function showFineTrim(view: FineTrimView): void {
	clearTimeout(hideTimer);
	useFineTrimStore.setState({ view, notice: null });
	if (view.byKeys) hideAfter(FINE_TRIM_SHOWN_MS.keys);
}

export function refuseFineTrim(notice: FineTrimNotice): void {
	useFineTrimStore.setState({ view: null, notice });
	hideAfter(FINE_TRIM_SHOWN_MS.notice);
}

export function hideFineTrim(): void {
	clearTimeout(hideTimer);
	const { view, notice } = useFineTrimStore.getState();
	if (view || notice) useFineTrimStore.setState({ view: null, notice: null });
}

/** Escape: back to the normal pointer, with no cut picked. False when there was nothing to leave. */
export function leaveFineTrim(): boolean {
	const { tool, picked } = useFineTrimStore.getState();
	hideFineTrim();
	if (!tool && !picked) return false;
	useFineTrimStore.setState({ tool: null, picked: null });
	return true;
}
