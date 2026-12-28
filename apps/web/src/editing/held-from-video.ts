// Held by hand, from a video (Properties): the server measures how the camera of one of the project's videos moves
// (agent/held-route.ts), and one Undo step gives that movement to the clip. The clip keeps a short curve, not the video.
import type { EditorCore } from "@/core";
import type { ElementRef } from "@/timeline/types";
import { askClipTool } from "./clip-tool";

/** Gives a clip the hand-held movement of a video in Media. Throws with the server's reason when it cannot be measured. */
export async function heldFromVideo({ editor, clip, mediaId, failed, fetchImpl }: { editor: EditorCore; clip: ElementRef; mediaId: string; /** What to say when the server gives no reason. */ failed: string; fetchImpl?: typeof fetch }): Promise<void> {
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	if (!projectId) throw new Error(failed);
	const { curve } = await askClipTool<{ curve: string }>({ tool: "held", body: { projectId, mediaId }, failed, fetchImpl });
	editor.timeline.updateElements({ updates: [{ trackId: clip.trackId, elementId: clip.elementId, patch: { params: { "held.like": "video", "held.curve": curve } } }] });
}
