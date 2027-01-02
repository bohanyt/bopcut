// How many pictures a second the first video of a film has: the film gets as many (`frame_after_file` in timeline/clips.blood).
// The server says it where it has FFmpeg; else the page counts the first ones itself.
import { report } from "./bridge.js";
import { media } from "./media.js";

/** So many are enough, and so long it may take, in milliseconds: the film begins without it then. */
const PICTURES = 120;
const PATIENCE = 2500;

async function rateOf(url) {
	const { ALL_FORMATS, BlobSource, Input, UrlSource } = await import("mediabunny");
	const input = new Input({ formats: ALL_FORMATS, source: url.startsWith("blob:") ? new BlobSource(await (await fetch(url)).blob()) : new UrlSource(url) });
	try {
		const track = await input.getPrimaryVideoTrack();
		return (await track?.computePacketStats(PICTURES))?.averagePacketRate ?? 0;
	} finally {
		input.dispose?.();
	}
}

/** Answers what the interface has to know of this file. Only the first one of an empty film is looked into. */
export async function infoFor(id) {
	const file = media.get(id);
	if (file?.what === "video" && file.url && !file.info.fps && !report()?.clips) {
		const late = new Promise((done) => setTimeout(done, PATIENCE, 0));
		const fps = await Promise.race([rateOf(file.url).catch(() => 0), late]);
		if (fps > 0) media.rated(id, fps);
	}
	return media.get(id)?.info;
}
