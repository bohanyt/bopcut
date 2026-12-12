// The imports the Media panel runs. A drop while one runs starts another, and one progress shows for
// all of them: its Cancel stops them all, and it goes away when the last one ends.

export class ImportRuns {
	private readonly runs = new Set<AbortController>();

	/** A new import's controller: Cancel aborts it. */
	start(): AbortController {
		const controller = new AbortController();
		this.runs.add(controller);
		return controller;
	}

	/** Ends an import; true when no other is running. */
	finish(controller: AbortController): boolean {
		this.runs.delete(controller);
		return this.runs.size === 0;
	}

	/** Cancels every import that runs. */
	cancelAll(): void {
		for (const controller of this.runs) controller.abort();
	}
}

/** Whether a cancelled import left files out: one that reported every file was not cut short. */
export function leftFilesOut({ cancelled, reported, total }: { cancelled: boolean; reported: number; total: number }): boolean {
	return cancelled && reported < total;
}
