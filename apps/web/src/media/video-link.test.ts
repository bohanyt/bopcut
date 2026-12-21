import { describe, expect, test } from "bun:test";
import { mediaGroupsFrom, pastedMediaLinks } from "./web-drop";
import { videoPage } from "./video-link";

describe("which links are a video's page", () => {
	test.each([
		"https://www.youtube.com/watch?v=jNQXAC9IVRw",
		"https://m.youtube.com/watch?app=desktop&v=jNQXAC9IVRw&t=10s",
		"https://music.youtube.com/watch?v=jNQXAC9IVRw",
		"https://youtu.be/jNQXAC9IVRw?si=abc",
		"https://www.youtube.com/shorts/abc-DEF_123",
		"https://www.youtube.com/live/abcDEF",
		"https://www.twitch.tv/videos/123456",
		"https://clips.twitch.tv/FunnyClip-1",
		"https://www.twitch.tv/someone/clip/FunnyClip-1",
		"https://www.tiktok.com/@some.one/video/7300000000000000000",
		"https://vt.tiktok.com/ZS123/",
		"https://www.instagram.com/reel/abc_1/",
		"https://www.facebook.com/watch/?v=123",
		"https://vimeo.com/76979871",
		"https://kick.com/someone/videos/6f0e-1",
	])("%s", (link) => expect(videoPage(link)).toBe("video"));

	test("a post may hold pictures instead; its photo page is one", () => {
		expect(videoPage("https://x.com/someone/status/123")).toBe("mixed");
		expect(videoPage("https://twitter.com/someone/status/123/photo/1")).toBeNull();
		expect(videoPage("https://www.instagram.com/p/abc/")).toBe("mixed");
		expect(videoPage("https://www.reddit.com/r/videos/comments/abc/title/")).toBe("mixed");
	});

	test.each([
		"https://www.youtube.com/",
		"https://www.youtube.com/@someone",
		"https://www.youtube.com/playlist?list=PL1",
		"https://www.twitch.tv/someone",
		"https://notyoutube.com/watch?v=jNQXAC9IVRw",
		"https://youtube.com.example.com/watch?v=jNQXAC9IVRw",
		"https://example.com/video.mp4",
		"ftp://youtu.be/abc",
		"not a link",
	])("not %s", (link) => expect(videoPage(link)).toBeNull());
});

describe("a drag or paste about a video (#2053)", () => {
	const video = "https://www.youtube.com/watch?v=jNQXAC9IVRw";
	const picture = (link: string) => `<a href="${link}"><img src="https://i.ytimg.com/vi/jNQXAC9IVRw/hq720.jpg"></a>`;

	test("the tab's address, a link, or a thumbnail that links to it: the video, not its picture", () => {
		expect(mediaGroupsFrom({ uriList: video })).toEqual([[video]]);
		expect(mediaGroupsFrom({ uriList: `# from Chrome\r\n${video}`, html: picture(video) })).toEqual([[video]]);
	});

	test("a picture dragged from a post stays that picture; the post's own link is asked for its video", () => {
		const post = "https://x.com/someone/status/123";
		expect(mediaGroupsFrom({ uriList: post, html: '<a><img src="https://pbs.twimg.com/media/a.jpg"></a>' })[0]?.[0]).toBe("https://pbs.twimg.com/media/a.jpg");
		expect(mediaGroupsFrom({ uriList: post })).toEqual([[post]]);
	});

	test("a pasted link is one too; text that only mentions it is not", () => {
		const paste = (text: string) => pastedMediaLinks({ getData: (type: string) => (type === "text/plain" ? text : "") } as DataTransfer);
		expect(paste(` ${video}\n`)).toEqual([video]);
		expect(paste(`look at ${video}`)).toEqual([]);
		expect(paste("https://example.com/article")).toEqual([]);
	});
});
