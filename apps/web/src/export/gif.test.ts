import { expect, test } from "bun:test";
import {
	DEFAULT_GIF_OPTIONS, GIF_SERVER_UNREACHABLE, checkGifServer, estimateGifBytes, gifFrameSize, gifOptionsProblem, gifQuery,
	gifSourceSize, gifVideoFormat, gifWidthChoices, makeGif, offeredGifWidth, parseGifQuery, readGifOptions,
} from "./gif";

test("the video a GIF is drawn into is at the GIF's width, the canvas's shape kept", () => {
	// Landscape: the shorter side is the height.
	expect(gifSourceSize({ width: 1920, height: 1080 }, 480)).toBe(270);
	expect(gifFrameSize({ width: 1920, height: 1080 }, 480)).toEqual({ width: 480, height: 270 });
	// Portrait: the shorter side is the width; the height stays even.
	expect(gifSourceSize({ width: 1080, height: 1920 }, 480)).toBe(480);
	expect(gifFrameSize({ width: 1080, height: 1920 }, 480)).toEqual({ width: 480, height: 854 });
	// A width at or above the canvas's: the canvas's own size.
	expect(gifSourceSize({ width: 640, height: 360 }, 640)).toBeUndefined();
	expect(gifSourceSize({ width: 640, height: 360 }, 800)).toBeUndefined();
	expect(gifFrameSize({ width: 640, height: 360 }, 800)).toEqual({ width: 640, height: 360 });
	// Never below the smallest export: a very wide canvas comes out wider than asked.
	expect(gifSourceSize({ width: 3840, height: 1080 }, 320)).toBe(144);
	expect(gifFrameSize({ width: 3840, height: 1080 }, 320)).toEqual({ width: 512, height: 144 });
});

test("an odd side is drawn as WebM: H.264 needs even ones", () => {
	expect(gifVideoFormat({ width: 480, height: 270 })).toBe("mp4");
	expect(gifVideoFormat({ width: 641, height: 360 })).toBe("webm");
	expect(gifVideoFormat({ width: 640, height: 361 })).toBe("webm");
});

test("the popover offers widths narrower than the canvas, and the canvas's own up to 800", () => {
	expect(gifWidthChoices(1920)).toEqual([320, 480, 640, 800]);
	expect(gifWidthChoices(800)).toEqual([320, 480, 640, 800]);
	expect(gifWidthChoices(720)).toEqual([320, 480, 640, 720]);
	expect(gifWidthChoices(200)).toEqual([200]);
	// A width chosen for a wider canvas is the widest offered below it.
	expect(offeredGifWidth(1920, 640)).toBe(640);
	expect(offeredGifWidth(720, 800)).toBe(720);
	expect(offeredGifWidth(500, 640)).toBe(500);
	expect(offeredGifWidth(200, 320)).toBe(200);
});

test("the size estimate grows with pixels and frames, more with a palette per frame", () => {
	const clip = { width: 480, height: 270, fps: 15, seconds: 10 };
	expect(estimateGifBytes({ ...clip, colors: "smaller" })).toBe(480 * 270 * 150 * 0.3);
	expect(estimateGifBytes({ ...clip, colors: "better" })).toBe(480 * 270 * 150 * 0.4);
	expect(estimateGifBytes({ ...clip, seconds: 20, colors: "smaller" })).toBe(2 * estimateGifBytes({ ...clip, colors: "smaller" }));
	// An empty timeline still makes one frame.
	expect(estimateGifBytes({ ...clip, seconds: 0, colors: "smaller" })).toBe(480 * 270 * 0.3);
});

test("an agent's GIF options are checked field by field; the ones left out are the defaults", () => {
	expect(gifOptionsProblem(undefined)).toBeNull();
	expect(gifOptionsProblem({})).toBeNull();
	expect(gifOptionsProblem({ width: 1920, fps: 50, loop: false, colors: "better" })).toBeNull();
	expect(gifOptionsProblem("small")).toContain("gif must be an object");
	expect(gifOptionsProblem(null)).toContain("gif must be an object");
	for (const width of [63, 1921, 320.5, "320"]) expect(gifOptionsProblem({ width })).toContain("gif.width");
	for (const fps of [0, 51, 12.5]) expect(gifOptionsProblem({ fps })).toContain("gif.fps");
	expect(gifOptionsProblem({ loop: "yes" })).toContain("gif.loop");
	expect(gifOptionsProblem({ colors: "best" })).toContain("gif.colors");
	expect(readGifOptions(undefined)).toEqual(DEFAULT_GIF_OPTIONS);
	expect(readGifOptions({ width: 320, colors: "better" })).toEqual({ ...DEFAULT_GIF_OPTIONS, width: 320, colors: "better" });
	expect(readGifOptions({ width: 5000, fps: "x", loop: 1 })).toEqual(DEFAULT_GIF_OPTIONS);
});

test("the server's query carries the frame rate, loop and colors, and is read back the same", () => {
	const options = { width: 320, fps: 24, loop: false, colors: "better" } as const;
	expect(gifQuery(options)).toBe("fps=24&loop=0&colors=better");
	expect(parseGifQuery(new URLSearchParams(gifQuery(options)))).toEqual({ fps: 24, loop: false, colors: "better" });
	expect(parseGifQuery(new URLSearchParams("fps=0&loop=1&colors=smaller"))).toContain("fps");
	expect(parseGifQuery(new URLSearchParams("fps=15&loop=yes&colors=smaller"))).toContain("loop");
	expect(parseGifQuery(new URLSearchParams("fps=15&loop=1"))).toContain("colors");
});

/** A fetch that answers `response` and keeps what it was asked. */
function fakeFetch(response: () => Response | Promise<Response>) {
	const calls: { url: string; init?: RequestInit }[] = [];
	const request = (async (url: string | URL | Request, init?: RequestInit) => {
		calls.push({ url: String(url), init });
		return response();
	}) as typeof fetch;
	return { request, calls };
}

test("the rendered video goes to the server, and the GIF comes back as a file", async () => {
	const video = new Blob(["video"], { type: "video/mp4" });
	const { request, calls } = fakeFetch(() => new Response("GIF89a…", { headers: { "Content-Type": "image/gif" } }));
	const gif = await makeGif(video, { width: 480, fps: 10, loop: true, colors: "smaller" }, new AbortController().signal, request);
	expect(calls).toHaveLength(1);
	expect(calls[0].url).toBe("/api/agent/gif-export?fps=10&loop=1&colors=smaller");
	expect(calls[0].init?.method).toBe("POST");
	expect(calls[0].init?.body).toBe(video);
	expect(gif.name).toBe("export.gif");
	expect(gif.type).toBe("image/gif");
	expect(await gif.text()).toBe("GIF89a…");
});

test("a refused GIF says the server's reason; an unreachable server says so; a cancel stays a cancel", async () => {
	const signal = new AbortController().signal;
	const refused = fakeFetch(() => Response.json({ error: "The GIF would be larger than 256 MB." }, { status: 413 }));
	await expect(makeGif(new Blob(["v"]), DEFAULT_GIF_OPTIONS, signal, refused.request)).rejects.toThrow("The GIF would be larger than 256 MB.");
	const broken = fakeFetch(() => new Response("<html>", { status: 500 }));
	await expect(makeGif(new Blob(["v"]), DEFAULT_GIF_OPTIONS, signal, broken.request)).rejects.toThrow("The GIF could not be made (500)");
	const down = fakeFetch(() => Promise.reject(new TypeError("Failed to fetch")));
	await expect(makeGif(new Blob(["v"]), DEFAULT_GIF_OPTIONS, signal, down.request)).rejects.toThrow(GIF_SERVER_UNREACHABLE);

	const cancel = new AbortController();
	const cancelled = fakeFetch(() => {
		cancel.abort();
		return Promise.reject(new DOMException("aborted", "AbortError"));
	});
	await expect(makeGif(new Blob(["v"]), DEFAULT_GIF_OPTIONS, cancel.signal, cancelled.request)).rejects.toMatchObject({ name: "AbortError" });
});

test("before the frames are drawn, the server is asked whether its FFmpeg runs", async () => {
	const signal = new AbortController().signal;
	const ready = fakeFetch(() => Response.json({ ok: true }));
	await checkGifServer(signal, ready.request);
	expect(ready.calls[0].url).toBe("/api/agent/video-convert");
	const missing = fakeFetch(() => Response.json({ error: "ffmpeg was not found. Install it or set BOPENCUT_FFMPEG." }, { status: 503 }));
	await expect(checkGifServer(signal, missing.request)).rejects.toThrow("ffmpeg was not found. Install it or set BOPENCUT_FFMPEG.");
	const down = fakeFetch(() => Promise.reject(new TypeError("Failed to fetch")));
	await expect(checkGifServer(signal, down.request)).rejects.toThrow(GIF_SERVER_UNREACHABLE);
});
