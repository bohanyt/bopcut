// An export that stops moving fails instead of hanging: every step of it (a frame drawn, a frame or a
// block of sound encoded, the file started or finished) must settle within a time limit. Without this a
// step that never settles kept the job "alive" forever, since the editor still reports in every few seconds.

/** How long one step of an export may take before it counts as stalled. */
export const EXPORT_STALL_MS = 60_000;

/** What the export was doing when it stopped moving. */
export type ExportStage = "starting" | "rendering" | "encoding video" | "mixing audio" | "encoding audio" | "finalizing";

export class ExportStalled extends Error {
	constructor(
		readonly stage: ExportStage,
		readonly waitedMs: number,
		readonly frame?: { index: number; seconds: number },
		/**
		 * The page was in the background while the step waited (another app or tab, the screen off): the
		 * browser pauses a hidden page, so the clips are not the likely cause.
		 */
		readonly background = false,
	) {
		const where = frame ? ` at frame ${frame.index + 1} (${frame.seconds.toFixed(2)} s)` : "";
		super(background
			? `The export paused${where} while this page was in the background (another app or tab, or the screen off). ` +
				"Keep the page open until it finishes, and export again."
			: `The export stalled${where}: ${stage} did not finish in ${Math.round(waitedMs / 1000)} s. Export again; ` +
				"if it stops at the same place, check the clips there (a video that does not decode, a 3D model, a very large picture).");
		this.name = "ExportStalled";
	}
}

/** When the page last went into the background, by `performance.now()`; one listener for the page's life. */
let lastHidden = -Infinity;
let watchedDocument: Document | null = null;
const pageHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

function watchVisibility(): void {
	// No page to watch (a worker, a server, a stand-in document): nothing counts as background.
	if (typeof document === "undefined" || typeof document.addEventListener !== "function" || watchedDocument === document) return;
	watchedDocument = document;
	document.addEventListener("visibilitychange", () => {
		if (pageHidden()) lastHidden = performance.now();
	});
}

/**
 * `step`, or an ExportStalled error (from `stalled`) when it has not settled within `ms`. `background`
 * says whether the page was hidden at any time while it waited.
 */
export function guardStall<T>(step: Promise<T>, ms: number, stalled: (wait: { background: boolean }) => ExportStalled): Promise<T> {
	watchVisibility();
	const started = performance.now();
	const hiddenAtStart = pageHidden();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const limit = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(stalled({ background: hiddenAtStart || pageHidden() || lastHidden >= started })), ms);
	});
	return Promise.race([step, limit]).finally(() => clearTimeout(timer));
}
