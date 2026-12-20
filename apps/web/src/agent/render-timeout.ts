import { renderGpuWorkaround } from "./render-gpu";

export const waitingForRender = "waiting for a tab";
export const waitingForGraphics = "waiting for graphics";
/** The hidden browser went down while it drew an export: another one goes on where it stopped. */
export const startingAgain = "starting the hidden browser again";
/** The stages of an export whose first frames are drawn. */
export const isDrawing = (stage: string | undefined) => /^(encoding [1-9]|continuing )/.test(stage ?? "");
/** An editor tab has the project open with an unfinished edit (a field being typed in, a drag). */
export const waitingForEdit = "waiting for an edit in the editor to finish";
/** Added to frames or an export rendered from the saved project while such an edit was still unfinished. */
export const editInProgressWarning = (kind: "frames" | "export") => "The editor had an unfinished edit (a field being typed in, or a drag) when " +
	(kind === "frames" ? "these frames were asked for. They show" : "this export was asked for. It shows") +
	" the saved project, without that edit. Ask again once the edit is finished.";

export function renderTimeoutMessage(timeoutMs: number, stage: string) {
	const advice = stage === waitingForRender
		? "Open the editor and retry, or increase --timeout."
		: "Increase --timeout and retry.";
	return `Timed out after ${timeoutMs / 1000} s without progress while ${stage}. ${advice}` +
		(stage === waitingForGraphics ? ` ${renderGpuWorkaround}` : "");
}
