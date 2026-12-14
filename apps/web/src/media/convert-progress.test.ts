import { expect, test } from "bun:test";
import { ffmpegProgressReader, handleConvertProgress, progressEntries, progressReporter, secondsLeft } from "./convert-progress";

/** Reads an event stream's text until it closes (or `until` matches what was read). */
async function readEvents(response: Response, until?: RegExp): Promise<string> {
	const reader = response.body!.getReader();
	const decoder = new TextDecoder();
	let text = "";
	for (;;) {
		const { done, value } = await reader.read();
		if (done) return text;
		text += decoder.decode(value);
		if (until?.test(text)) {
			await reader.cancel();
			return text;
		}
	}
}

test("FFmpeg's -progress output gives the seconds written, in whatever pieces it arrives (#1627)", () => {
	const seen: (number | "report")[] = [];
	const read = ffmpegProgressReader((seconds) => seen.push(seconds), () => seen.push("report"));
	read("frame=10\nout_time_us=1500");
	read("000\nprogress=continue\nframe=20\r\nout_time_ms=3000000\r\n");
	read("out_time=00:00:03.000000\nout_time_us=N/A\nprogress=end\n");
	expect(seen).toEqual([1.5, "report", 3, "report"]);
});

test("the time left follows the pace so far, and is unknown at first and while the file is finished (#1627)", () => {
	expect(secondsLeft({ elapsedMs: 1000, fraction: 0.5 })).toBeNull();
	expect(secondsLeft({ elapsedMs: 10_000, fraction: 0.01 })).toBeNull();
	expect(secondsLeft({ elapsedMs: 10_000, fraction: 0.25 })).toBe(30);
	expect(secondsLeft({ elapsedMs: 60_000, fraction: 0.995 })).toBeNull();
});

test("a listener gets the state so far, each change at most twice a second (a new stage at once), then done (#1627)", async () => {
	let clock = 0;
	const reporter = progressReporter("job-progress-1", () => clock);
	reporter.report({ stage: "waiting" });
	const controller = new AbortController();
	const response = handleConvertProgress(new Request("http://localhost/api/agent/video-convert?progress=job-progress-1", { signal: controller.signal }), { pingMs: 60_000 });
	expect(response.headers.get("Content-Type")).toBe("text/event-stream");
	const reading = readEvents(response);
	reporter.report({ stage: "converting", fraction: 0, secondsLeft: null });
	clock = 100;
	// Too soon after the last one: held, then sent as the latest.
	reporter.report({ stage: "converting", fraction: 0.1, secondsLeft: null });
	reporter.report({ stage: "converting", fraction: 0.2, secondsLeft: 40 });
	await new Promise((resolve) => setTimeout(resolve, 450));
	clock = 600;
	reporter.finish();
	const text = await reading;
	const events = [...text.matchAll(/event: (\w+)\ndata: (.*)\n\n/g)].map(([, name, data]) => [name, JSON.parse(data)]);
	expect(events).toEqual([
		["progress", { stage: "waiting" }],
		["progress", { stage: "converting", fraction: 0, secondsLeft: null }],
		["progress", { stage: "converting", fraction: 0.2, secondsLeft: 40 }],
		["done", {}],
	]);
	expect(progressEntries()).toBe(0);
});

test("a listener that leaves, or one for a conversion that never starts, leaves nothing behind; a bad id is refused (#1627)", async () => {
	const controller = new AbortController();
	const response = handleConvertProgress(new Request("http://localhost/api/agent/video-convert?progress=never-started", { signal: controller.signal }));
	expect(progressEntries()).toBe(1);
	controller.abort();
	await readEvents(response);
	expect(progressEntries()).toBe(0);
	expect(handleConvertProgress(new Request("http://localhost/api/agent/video-convert?progress=../x")).status).toBe(400);
	// A request without an id reports to no one and keeps nothing.
	const silent = progressReporter(null);
	silent.report({ stage: "waiting" });
	silent.finish();
	expect(progressEntries()).toBe(0);
});
