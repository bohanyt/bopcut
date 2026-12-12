import { waitAtMost } from "@/utils/abort";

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

/**
 * How long the page has been in the background, by `performance.now()` (the clock the stall timer runs
 * on): the hidden spells that ended, plus the one going on. One listener for the page's life.
 */
let hiddenTotal = 0;
let hiddenSince: number | null = null;
let watchedDocument: Document | null = null;
/**
 * Whether hiding the page pauses an export on it. The hidden render page is launched with timer
 * throttling and renderer backgrounding off (see launchBrowser), so a hidden state there says nothing
 * about a stall.
 */
let pausesInBackground = true;
const pageHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";
const hiddenMs = () => hiddenTotal + (hiddenSince === null ? 0 : performance.now() - hiddenSince);

/** For a page the browser keeps running while hidden: a stall there is never put down to the background. */
export function pageKeepsRunningHidden(keeps = true): void {
	pausesInBackground = !keeps;
}

/** False when there is no page to watch (a worker, a server, a stand-in document): nothing counts as background. */
function watchVisibility(): boolean {
	if (typeof document === "undefined" || typeof document.addEventListener !== "function") return false;
	if (watchedDocument === document) return true;
	watchedDocument = document;
	hiddenTotal = 0;
	hiddenSince = pageHidden() ? performance.now() : null;
	document.addEventListener("visibilitychange", () => {
		const now = performance.now();
		if (pageHidden()) hiddenSince ??= now;
		else if (hiddenSince !== null) {
			hiddenTotal += now - hiddenSince;
			hiddenSince = null;
		}
	});
	return true;
}

/**
 * `step`, or an ExportStalled error (from `stalled`) when it has not settled within `ms`. `background`
 * says the page was hidden for at least half of that wait: the browser paused it, rather than a quick
 * look at another app while a step was stuck.
 */
export function guardStall<T>(step: Promise<T>, ms: number, stalled: (wait: { background: boolean }) => ExportStalled): Promise<T> {
	const watching = watchVisibility() && pausesInBackground;
	const hiddenAtStart = hiddenMs();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const limit = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(stalled({ background: watching && hiddenMs() - hiddenAtStart >= ms / 2 })), ms);
	});
	return Promise.race([step, limit]).finally(() => clearTimeout(timer));
}

/** How long a stalled mix is waited for to close once let go of (its stuck work may never settle). */
export const STALLED_RELEASE_MS = 2_000;

/**
 * `blocks` (a mix of the timeline's sound), each block's wait guarded as `stage` (see guardStall): a block
 * that does not come within `ms` ends them with ExportStalled instead of holding the export for good.
 */
export async function* guardBlockStalls<T>(
	blocks: AsyncGenerator<T, void, unknown>,
	stage: ExportStage,
	ms = EXPORT_STALL_MS,
): AsyncGenerator<T, void, unknown> {
	try {
		for (;;) {
			const next = await guardStall(blocks.next(), ms, ({ background }) => new ExportStalled(stage, ms, undefined, background));
			if (next.done) return;
			yield next.value;
		}
	} finally {
		await waitAtMost(blocks.return(), STALLED_RELEASE_MS);
	}
}
