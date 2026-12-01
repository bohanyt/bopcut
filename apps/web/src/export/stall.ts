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
	) {
		const where = frame ? ` at frame ${frame.index + 1} (${frame.seconds.toFixed(2)} s)` : "";
		super(
			`The export stalled${where}: ${stage} did not finish in ${Math.round(waitedMs / 1000)} s. Export again; ` +
			"if it stops at the same place, check the clips there (a video that does not decode, a 3D model, a very large picture).",
		);
		this.name = "ExportStalled";
	}
}

/** `step`, or an ExportStalled error (from `stalled`) when it has not settled within `ms`. */
export function guardStall<T>(step: Promise<T>, ms: number, stalled: () => ExportStalled): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const limit = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(stalled()), ms);
	});
	return Promise.race([step, limit]).finally(() => clearTimeout(timer));
}
