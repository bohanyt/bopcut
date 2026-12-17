import type { Command } from "@/commands";
import type { EditorCore } from "@/core";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";
import { computeGroupResize, type ResizeSide } from "@/timeline/group-resize";
import { buildResizeMembers, hasResizeChanges } from "@/timeline/controllers/resize-controller";
import { isLockedElement, lockedRefs } from "@/timeline/lock";
import { toastLockedClips } from "@/timeline/locked-toast";
import { isHeldAtMainStart, showMainStartHint } from "@/timeline/main-start";
import { closeMainStartGap } from "@/timeline/close-gaps";

/** The edge a held arrow is moving: the frames so far, and the Undo step they made (none if nothing moved). */
let holding: { elementId: string; side: ResizeSide; frames: number; command: Command | null } | null = null;

/** The held key was let go, or the handle lost focus: the next press starts a step of its own. */
export function releaseTrimNudge(): void {
	holding = null;
}

/**
 * Moves one edge of a clip by whole frames from the keyboard, as a drag of its trim handle would: the
 * selected clips' same edges move with it when it is among them, within their sources, their neighbours
 * and the start of the timeline. One Undo step; a held key (`repeat`) grows the step its first press
 * made instead of adding one per repeat. Says nothing changed by answering false.
 */
export function nudgeTrimEdge({ editor, elementId, side, frames, repeat = false }: {
	editor: EditorCore;
	elementId: string;
	side: ResizeSide;
	frames: number;
	repeat?: boolean;
}): boolean {
	const held = repeat && holding?.elementId === elementId && holding.side === side ? holding : null;
	holding = null;
	let tracks = editor.scenes.getActiveScene().tracks;
	const track = [...tracks.overlay, tracks.main, ...tracks.audio].find((candidate) =>
		candidate.elements.some(({ id }) => id === elementId));
	const element = track?.elements.find(({ id }) => id === elementId);
	const fps = editor.project.getActiveOrNull()?.settings.fps;
	if (!track || !element || !fps || frames === 0) return false;
	if (isLockedElement(track, element)) {
		toastLockedClips(1);
		return false;
	}
	// The held key's step is taken back and made again with this frame added. An edit made since keeps
	// it (it is no longer the last step), and this press starts a step of its own.
	if (held && (held.command === null || editor.command.undoIfLast(held.command))) {
		frames += held.frames;
		tracks = editor.scenes.getActiveScene().tracks;
	}
	const ref = { trackId: track.id, elementId };
	const selection = editor.selection.getSelectedElements();
	const withSelection = selection.some((selected) => selected.trackId === ref.trackId && selected.elementId === elementId);
	const refs = withSelection ? selection : [ref];
	// Locked clips elsewhere in the selection keep their edges while the others trim, as in a drag.
	const locked = withSelection ? lockedRefs(tracks, refs).length : 0;
	if (locked > 0) toastLockedClips(locked);
	const members = buildResizeMembers({ tracks, selectedElements: refs, scenes: editor.scenes.getScenes() });
	const frame = Math.round((TICKS_PER_SECOND * fps.denominator) / fps.numerator);
	const result = computeGroupResize({ members, side, deltaTime: mediaTime({ ticks: frame * frames }), fps });
	holding = { elementId, side, frames, command: null };
	if (!hasResizeChanges({ members, result })) return false;
	const atMainStart = result.updates.some((update) =>
		isHeldAtMainStart({ tracks, trackId: update.trackId, elementId: update.elementId, startTime: update.patch.startTime }));
	holding.command = editor.timeline.updateElements({ updates: result.updates }) ?? null;
	// With Ripple editing the clips after it follow, so no gap opens and nothing needs saying.
	if (atMainStart && !editor.command.isRippleEnabled) showMainStartHint("trim", () => closeMainStartGap(editor));
	return true;
}
