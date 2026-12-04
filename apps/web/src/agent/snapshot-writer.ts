/** The part of the editor's readiness that decides whether a snapshot goes out now. */
export type SaveState = { pendingSave: boolean; saveError: unknown };

/**
 * Sends the agent snapshot `delayMs` after the last change. While a save is still to land, no snapshot is
 * built: the save's end changes readiness, which schedules the next one, so one edit writes one snapshot
 * instead of a pending one and a saved one 0.8 s apart (each is a whole timeline, written twice on the
 * server). While edits keep a save pending, a snapshot still goes out once `saveWaitMs` has passed.
 */
export function createSnapshotWriter({
	readiness,
	isActive = () => true,
	send,
	delayMs = 800,
	saveWaitMs = 5000,
	now = Date.now,
}: {
	readiness: () => SaveState;
	/** False once the editor it writes for is gone: a snapshot still waiting is dropped. */
	isActive?: () => boolean;
	send: () => void;
	delayMs?: number;
	saveWaitMs?: number;
	now?: () => number;
}) {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let skippedSince: number | undefined;
	return {
		schedule() {
			clearTimeout(timer);
			timer = setTimeout(() => {
				timer = undefined;
				if (!isActive()) return;
				const { pendingSave, saveError } = readiness();
				if (pendingSave && !saveError) {
					skippedSince ??= now();
					if (now() - skippedSince < saveWaitMs) return;
				}
				skippedSince = undefined;
				send();
			}, delayMs);
		},
	};
}
