// The editor's range cut: cuts what is between the In and Out marks out of every track of the open
// scene, as one Undo step, then clears the marks and puts the playhead on the join.
import { toast } from "sonner";
import { AgentDraftCommand } from "@/agent/draft-command";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import { agentIdsOf } from "@/timeline/range-cut";
import { generateUUID } from "@/utils/id";
import { TICKS_PER_SECOND, type MediaTime } from "@/wasm";
import { cutMarkedRange } from "./marked-range";
import { marksOf, useRangeMarksStore } from "./range-marks-store";

/** The playhead on a whole frame: marks sit where a frame starts. */
function frameAt(editor: EditorCore, time: MediaTime): MediaTime {
	const { numerator, denominator } = editor.project.getActive().settings.fps;
	const frame = (TICKS_PER_SECOND * denominator) / numerator;
	return Math.round(Math.round(time / frame) * frame) as MediaTime;
}

/** The range cut's refusals show one at a time: pressing the key again replaces the message instead of stacking it. */
export const RANGE_CUT_TOAST_ID = "range-cut";

export function markRangeIn(editor: EditorCore, time = editor.playback.getCurrentTime()): void {
	const scene = editor.scenes.getActiveSceneOrNull();
	if (scene) useRangeMarksStore.getState().markIn(scene.id, frameAt(editor, time));
}

export function markRangeOut(editor: EditorCore, time = editor.playback.getCurrentTime()): void {
	const scene = editor.scenes.getActiveSceneOrNull();
	if (scene) useRangeMarksStore.getState().markOut(scene.id, frameAt(editor, time));
}

export function cutMarkedRangeInEditor(editor: EditorCore): boolean {
	const t = getBrowserTranslator();
	const scene = editor.scenes.getActiveSceneOrNull();
	const marks = marksOf(useRangeMarksStore.getState().marks, scene?.id);
	if (!scene || marks?.in === undefined || marks.out === undefined) {
		toast.info(t("timeline.rangeNeedsMarks"), { id: RANGE_CUT_TOAST_ID });
		return false;
	}
	const result = cutMarkedRange({
		scene,
		inTime: marks.in,
		outTime: marks.out,
		fps: editor.project.getActive().settings.fps,
		newId: generateUUID,
		takenAgentIds: agentIdsOf(editor.scenes.getScenes().map((other) => other.tracks)),
	});
	if ("error" in result) {
		const options = { id: RANGE_CUT_TOAST_ID };
		if (result.error === "compound") toast.info(t("timeline.rangeInCompound"), options);
		else if (result.error === "locked") toast.error(t("timeline.rangeLocked", { name: result.name ?? "" }), options);
		else if (result.error === "short") toast.info(t("timeline.rangeTooShort"), options);
		else toast.info(t("timeline.rangeEmpty"), options);
		return false;
	}
	const before = editor.scenes.getScenes();
	const after = before.map((each) => (each.id === scene.id ? result.scene : each));
	// One Undo step for the tracks and the notes together.
	editor.command.named("history.cutRange", () =>
		editor.command.execute({ command: new AgentDraftCommand({ before, after, selection: [], openBefore: scene.id }) }));
	editor.selection.clearSelection();
	useRangeMarksStore.getState().clear();
	editor.playback.seek({ time: result.start });
	toast.success(t("timeline.rangeCut", { seconds: ((result.end - result.start) / TICKS_PER_SECOND).toFixed(2) }));
	return true;
}
