import { expect, spyOn, test } from "bun:test";
import type { FetchProgress } from "@/media/convert-progress";
import { RETRIEVE_STREAM, retrieve } from "./client";
import { type Runner, streamRetrieve, toolsFromEnv } from "./server";

const LAN = { BOPENCUT_ALLOW_PRIVATE_URLS: "1" };
const url = "https://example.com/v";
const line = (done: number) => `bopcut-progress ${JSON.stringify({ status: "downloading", downloaded_bytes: done, total_bytes: 100 })} {}\n`;
const deps = (runner: Runner) => ({ filesRoot: "unused", tools: { ...toolsFromEnv({}), ytdlp: ["yt-dlp"] }, runner, env: LAN });
/** The client on one end and the server's answer on the other. */
const over = (runner: Runner, options?: Parameters<typeof streamRetrieve>[2]) =>
	(async (_path: string, init: RequestInit) => {
		expect(new Headers(init.headers).get("accept")).toBe(RETRIEVE_STREAM);
		return streamRetrieve(JSON.parse(String(init.body)), deps(runner), options);
	}) as unknown as typeof fetch;

test("one reply brings the steps as they happen, then the answer (#2053)", async () => {
	const heard: FetchProgress[] = [];
	const info = await retrieve<{ title: string; long?: true }>({ kind: "info", url }, {
		onProgress: (progress) => heard.push(progress),
		fetchImpl: over(async () => ({ stdout: JSON.stringify({ title: "A trip", duration: 90 }), stderr: "" })),
	});
	expect(info).toMatchObject({ title: "A trip" });
	expect(info.long).toBeUndefined();
	expect(heard).toEqual([]);
	// A video: its progress lines are passed on, and the reason nothing came is the error.
	const failed = retrieve({ kind: "video", quality: "light", url }, {
		onProgress: (progress) => heard.push(progress),
		fetchImpl: over(async (_command, _args, _signal, _root, output) => {
			output?.onStdout?.(line(10));
			output?.onStdout?.(line(20));
			return { stdout: "", stderr: "" };
		}, { everyMs: 0, pingMs: 1 }),
	});
	await expect(failed).rejects.toThrow("nothing was downloaded");
	expect(heard.map(({ bytes }) => bytes)).toEqual([10, 20]);
});

test("a video over the length that is fetched whole says so", async () => {
	const { maxSectionSeconds } = toolsFromEnv({});
	const info = await retrieve<{ long?: true }>({ kind: "info", url }, {
		fetchImpl: over(async () => ({ stdout: JSON.stringify({ title: "A stream", duration: maxSectionSeconds + 1 }), stderr: "" })),
	});
	expect(info.long).toBe(true);
});

test("leaving stops the download; a server that ends in the middle is said", async () => {
	let stopped = false;
	const started = Promise.withResolvers<void>();
	const response = streamRetrieve({ kind: "video", quality: "light", url }, deps((_command, _args, signal) => new Promise((_resolve, reject) => {
		signal?.addEventListener("abort", () => { stopped = true; reject(signal.reason); }, { once: true });
		started.resolve();
	})), { pingMs: 1 });
	const errors = spyOn(console, "error").mockImplementation(() => {});
	try {
		const reader = response.body!.getReader();
		await started.promise;
		await reader.cancel();
		expect(stopped).toBe(true);
	} finally {
		errors.mockRestore();
	}
	const cut = (async () => new Response('{"progress":{"stage":"fetching","fraction":0.5}}\n')) as unknown as typeof fetch;
	await expect(retrieve({ kind: "info", url }, { fetchImpl: cut })).rejects.toThrow("The editor's server did not answer");
});
