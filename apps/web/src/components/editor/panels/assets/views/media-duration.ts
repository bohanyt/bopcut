/**
 * A media file's length in seconds as m:ss. Under a second it shows tenths (0:00.4), at least 0:00.1,
 * so a short voice-over take never reads 0:00.
 */
export function formatDuration({ duration }: { duration: number }): string {
	if (duration < 1) return `0:00.${Math.max(1, Math.floor(duration * 10))}`;
	const min = Math.floor(duration / 60);
	const sec = Math.floor(duration % 60);
	return `${min}:${sec.toString().padStart(2, "0")}`;
}
