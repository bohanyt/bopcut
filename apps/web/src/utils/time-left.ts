// How long a running job (an export, a video conversion) still needs, worked out and said the same way for each.
import type { createTranslator } from "@/i18n/translate";

/**
 * The seconds a job still needs at the pace it kept: `done` of the work in `elapsedMs`, with `fraction` done in
 * all. Null until it has run 2 s and done 2%, and from 99% on, while the file is finished and no more work counts.
 */
export function secondsLeftAtPace({ elapsedMs, done, fraction }: { elapsedMs: number; done: number; fraction: number }): number | null {
	const elapsed = elapsedMs / 1000;
	if (elapsed < 2 || done < 0.02 || fraction >= 0.99) return null;
	return Math.max(1, Math.round((elapsed * (1 - fraction)) / done));
}

/** The time left, in seconds up to a minute and a half, then in minutes. */
export function timeLeftMessage(t: ReturnType<typeof createTranslator>, seconds: number): string {
	return seconds < 90 ? t("export.secondsLeft", { count: seconds }) : t("export.minutesLeft", { count: Math.round(seconds / 60) });
}
