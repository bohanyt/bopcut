// Videos found by keywords, for footage by goal: yt-dlp's YouTube search, read as a flat list (no video
// page is opened, nothing is downloaded). Running and upcoming live streams are left out, as sections of
// them are refused until their replay exists. Node only: used by the agent API route and the retrieve CLI.
import { type RetrievalDeps, defaultRunner, runTool, toolsFromEnv, ytDlpJobArgs } from "./server";
import { RetrievalError } from "./server-errors";
import { isHttpUrl } from "./time";

export const MAX_VIDEO_RESULTS = 30;

/** A video found: `url` works for sections, frames and transcripts. */
export type VideoHit = {
	url: string;
	id: string;
	title: string;
	channel?: string;
	/** Seconds. */
	duration?: number;
	views?: number;
	/** A replay of a live stream. */
	wasLive?: true;
	thumbnail?: string;
};

type Entry = {
	id?: unknown; url?: unknown; title?: unknown; channel?: unknown; uploader?: unknown; duration?: unknown;
	view_count?: unknown; live_status?: unknown; thumbnails?: { url?: unknown; width?: unknown }[];
};

const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined);
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);

function hitOf(entry: Entry): VideoHit | null {
	const id = text(entry.id);
	const title = text(entry.title);
	if (!id || !title || !/^[\w-]{6,20}$/.test(id)) return null;
	const url = isHttpUrl(entry.url) ? entry.url : `https://www.youtube.com/watch?v=${id}`;
	const thumbnail = (entry.thumbnails ?? [])
		.filter((thumb): thumb is { url: string; width?: unknown } => typeof thumb?.url === "string" && thumb.url.startsWith("https://"))
		.sort((a, b) => (count(b.width) ?? 0) - (count(a.width) ?? 0))[0]?.url;
	const channel = text(entry.channel) ?? text(entry.uploader);
	const duration = count(entry.duration);
	const views = count(entry.view_count);
	return {
		url, id, title,
		...(channel && { channel }),
		...(duration !== undefined && { duration }),
		...(views !== undefined && { views }),
		...(entry.live_status === "was_live" && { wasLive: true as const }),
		...(thumbnail && { thumbnail }),
	};
}

/** Up to `limit` videos for `query`, most relevant first; `skippedLive` counts running or upcoming live streams left out. */
export async function searchVideos(query: string, { limit = 10, ...deps }: RetrievalDeps & { limit?: number }): Promise<{ results: VideoHit[]; skippedLive: number }> {
	const { ytdlp } = deps.tools ?? toolsFromEnv(deps.env);
	const output = await runTool(deps.runner ?? defaultRunner, ytdlp, [
		...ytDlpJobArgs(), "--flat-playlist", "--dump-single-json", "--no-warnings", "--ignore-errors", "--", `ytsearch${limit}:${query}`,
	], "yt-dlp", deps.signal, deps.filesRoot);
	let list: { entries?: Entry[] };
	try {
		list = JSON.parse(output);
	} catch {
		throw new RetrievalError("yt-dlp gave no search results to read; check that it is up to date");
	}
	const entries = Array.isArray(list?.entries) ? list.entries : [];
	const live = entries.filter((entry) => entry?.live_status === "is_live" || entry?.live_status === "is_upcoming");
	const results = entries.filter((entry) => entry && !live.includes(entry)).map(hitOf).filter((hit): hit is VideoHit => !!hit);
	return { results, skippedLive: live.length };
}
