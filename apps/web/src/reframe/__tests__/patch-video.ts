// A small synthetic video for tests that read frames with ffmpeg.

/**
 * A grey 320 × 180 video with a 40 × 40 white patch (a black and a grey box in it) moving sideways: its
 * left edge at `x` (an ffmpeg expression of the time `t`), its top at 70, at `rate` frames a second.
 * `output` goes before the file name (for example a key frame spacing).
 */
export function makePatchVideo(ffmpegPath: string, file: string, seconds: number, x = "20+80*t", output: string[] = [], rate = 30) {
	const made = Bun.spawnSync([ffmpegPath, "-hide_banner", "-loglevel", "error", "-y",
		"-f", "lavfi", "-i", `color=c=0x505050:s=320x180:r=${rate}:d=${seconds}`,
		"-f", "lavfi", "-i", `color=c=white:s=40x40:r=${rate}:d=${seconds}`,
		"-filter_complex", `[1]drawbox=x=5:y=5:w=15:h=15:color=black:t=fill,drawbox=x=24:y=20:w=10:h=14:color=0x808080:t=fill[p];[0][p]overlay=x='${x}':y=70:eval=frame`,
		"-c:v", "mpeg4", "-q:v", "2", "-pix_fmt", "yuv420p", ...output, file]);
	if (made.exitCode !== 0) throw new Error(made.stderr.toString());
}
