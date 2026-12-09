/**
 * The audio track of a media file that the editor and the agent tools hear: the one chosen for the file,
 * else its first. Recordings with several tracks (a mix, the microphone, the game, a call) keep each one
 * apart, and the first is a predictable default, unlike FFmpeg's own choice (the track with most channels).
 */
export function audioTrackOf(asset: { audioTrack?: unknown } | null | undefined): number {
	const track = asset?.audioTrack;
	return typeof track === "number" && Number.isSafeInteger(track) && track > 0 ? track : 0;
}

/** FFmpeg output options that take only that audio track of input `input`. */
export function ffmpegAudioMap(track: number, input = 0): string[] {
	return ["-map", `${input}:a:${track}`];
}
