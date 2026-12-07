import { EditorCore } from "@/core";
import { subscribeTimelineGestures } from "@/timeline/gesture-state";

/** Longer than the server waits for the edit (render-server.ts): after that the request is answered anyway. */
const EDIT_WATCH_MS = 15_000;
/** The wait of each kind of request, and its editor. */
const waits = new Map<string, { editor: EditorCore; stop: () => void }>();

/**
 * A render request came while an edit is unfinished in this tab (a field being typed in, a drag):
 * what is rendered now would show a half-made change that no snapshot has. `read` is called once,
 * the moment `held()` no longer holds: the edit has ended and its change is saved (an unsaved change
 * keeps the tab from taking a request). No polling: the timeline, its gestures and the save tell.
 * One wait per kind of request, given up after EDIT_WATCH_MS.
 */
export function readWhenEditEnds({ kind, held, read }: { kind: "frames" | "export"; held: () => boolean; read: () => void }) {
	const editor = EditorCore.getInstance();
	const waiting = waits.get(kind);
	if (waiting?.editor === editor) return;
	waiting?.stop();
	const stop = () => {
		for (const unsubscribe of unsubscribes) unsubscribe();
		clearTimeout(expiry);
		if (waits.get(kind)?.stop === stop) waits.delete(kind);
	};
	const check = () => {
		if (held()) return;
		stop();
		read();
	};
	const unsubscribes = [editor.timeline.subscribe(check), editor.save.subscribe(check), subscribeTimelineGestures(check)];
	const expiry = setTimeout(stop, EDIT_WATCH_MS);
	waits.set(kind, { editor, stop });
}
