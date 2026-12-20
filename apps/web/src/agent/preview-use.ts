import { onTabStream, onTabStreamMessage } from "./tab-stream";

// An export in the hidden browser and the preview draw with the same graphics card, and on a laptop with one
// the preview then skips frames. So while such an export runs, a tab whose preview draws says so now and then,
// and the export pauses between its frames for as long (see SceneExporter). With no export running nothing is sent.

/** How often a preview that keeps drawing says so. */
const TELL_MS = 2500;

let exporting = false;
let told = Number.NEGATIVE_INFINITY;

/** The preview draws a frame. */
export function previewDraws({ now = performance.now(), request = fetch }: { now?: number; request?: typeof fetch } = {}): void {
	if (!exporting || now - told < TELL_MS) return;
	told = now;
	void request("/api/agent/preview-use", { method: "POST" }).catch(() => {});
}

/** Hears from the server when an export in the hidden browser starts and ends. */
export function watchHiddenExport(): () => void {
	const hear = (on: boolean) => {
		exporting = on;
		told = Number.NEGATIVE_INFINITY;
	};
	const offMessages = onTabStreamMessage((_projectId, event, data) => {
		if (event === "hidden-export") hear(data === true);
	});
	// A stream that opens again is told anew.
	const offStream = onTabStream((stream) => {
		if (!stream) hear(false);
	});
	return () => {
		offMessages();
		offStream();
		hear(false);
	};
}
