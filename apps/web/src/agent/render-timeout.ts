import { renderGpuWorkaround } from "./render-gpu";

export const waitingForRender = "waiting for a tab";
export const waitingForGraphics = "waiting for graphics";
/** An editor tab has the project open with an unfinished edit (a field being typed in, a drag). */
export const waitingForEdit = "waiting for an edit in the editor to finish";
/** Added to frames rendered from the saved project while such an edit was still unfinished. */
export const editInProgressWarning = "The editor had an unfinished edit (a field being typed in, or a drag) when these frames were asked for. They show the saved project, without that edit. Ask again once the edit is finished.";

export function renderTimeoutMessage(timeoutMs: number, stage: string) {
	const advice = stage === waitingForRender
		? "Open the editor and retry, or increase --timeout."
		: "Increase --timeout and retry.";
	return `Timed out after ${timeoutMs / 1000} s without progress while ${stage}. ${advice}` +
		(stage === waitingForGraphics ? ` ${renderGpuWorkaround}` : "");
}
