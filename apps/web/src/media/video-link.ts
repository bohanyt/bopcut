// Which links are the page of a video (YouTube, Twitch, TikTok and the like), which is fetched with yt-dlp
// rather than as a file (#2053).

/** Pages that are one video, by host (a subdomain counts too): what their path, or path and query, looks like. */
const VIDEO_PAGES: readonly [host: string, page: RegExp][] = [
	["youtube.com", /^\/(?:watch\?(?:.*&)?v=[\w-]+|(?:shorts|live|embed|v)\/[\w-]+)/],
	["youtube-nocookie.com", /^\/embed\/[\w-]+/],
	["youtu.be", /^\/[\w-]+/],
	["clips.twitch.tv", /^\/[\w-]+/],
	["twitch.tv", /^\/(?:videos\/\d+|[\w-]+\/(?:clip|v(?:ideo)?)\/[\w-]+)/],
	["tiktok.com", /^\/(?:@[\w.-]+\/video\/\d+|t\/\w+)/],
	["vm.tiktok.com", /^\/\w+/],
	["vt.tiktok.com", /^\/\w+/],
	["instagram.com", /^\/(?:[\w.]+\/)?reels?\/[\w-]+/],
	["facebook.com", /^\/(?:watch\/?\?(?:.*&)?v=\d+|reel\/\d+|share\/[rv]\/\w+|[\w.]+\/videos\/)/],
	["fb.watch", /^\/[\w-]+/],
	["vimeo.com", /^\/(?:video\/|channels\/[\w-]+\/)?\d+/],
	["dailymotion.com", /^\/video\/\w+/],
	["dai.ly", /^\/\w+/],
	["streamable.com", /^\/\w+/],
	["bilibili.com", /^\/video\/\w+/],
	["bilibili.tv", /^\/(?:\w+\/)?video\/\d+/],
	["kick.com", /^\/(?:video\/[\w-]+|[\w-]+\/(?:videos|clips)\/[\w-]+)/],
];

/** Pages that hold a video or pictures: a picture dragged from one is taken as the picture it is. */
const MIXED_PAGES: readonly [host: string, page: RegExp][] = [
	["x.com", /^\/\w+\/status\/\d+(?!.*\/photo\/)/],
	["twitter.com", /^\/\w+\/status\/\d+(?!.*\/photo\/)/],
	["instagram.com", /^\/(?:[\w.]+\/)?(?:p|tv)\/[\w-]+/],
	["reddit.com", /^\/r\/\w+\/comments\/\w+/],
	["threads.net", /^\/@[\w.]+\/post\/[\w-]+/],
	["threads.com", /^\/@[\w.]+\/post\/[\w-]+/],
];

/** "video" for the page of a video, "mixed" for one that may hold pictures instead, else null. */
export function videoPage(link: string): "video" | "mixed" | null {
	let url: URL;
	try {
		url = new URL(link);
	} catch {
		return null;
	}
	if (url.protocol !== "https:" && url.protocol !== "http:") return null;
	const host = url.hostname.toLowerCase(), page = url.pathname + url.search;
	const among = (pages: typeof VIDEO_PAGES) => pages.some(([name, path]) => (host === name || host.endsWith(`.${name}`)) && path.test(page));
	return among(VIDEO_PAGES) ? "video" : among(MIXED_PAGES) ? "mixed" : null;
}
