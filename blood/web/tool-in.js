/** The tool of others that a refusal says is missing, as `app/tools.js` calls it, or null. */
export function toolIn(why) {
	const [, name] = /\b(ffmpeg|ffprobe|yt-dlp)(?: is)? not (?:installed|found)\b/i.exec(why ?? "") ?? [];
	return name ? (/^yt/i.test(name) ? "yt-dlp" : "ffmpeg") : null;
}
