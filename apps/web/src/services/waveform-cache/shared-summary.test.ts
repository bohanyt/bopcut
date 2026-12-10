import { expect, spyOn, test } from "bun:test";
import { RemoteMediaFile } from "@/media/media-file";
import { recordMediaFileVersion } from "@/services/storage/media-file-version";
import { serverWaveforms } from "./shared-summary";

/** Answers every fetch with `answer` and keeps the requests. */
function fakeServer(answer: () => Response) {
	const requests: Request[] = [];
	const spy = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
		requests.push(new Request(new URL(String(input), "http://localhost"), init));
		return answer();
	}, { preconnect: fetch.preconnect }));
	return { requests, restore: () => spy.mockRestore() };
}

const signal = new AbortController().signal;
const shape = { "X-Waveform-Sample-Rate": "48000", "X-Waveform-Total-Samples": "200", "X-Waveform-Bucket-Size": "128" };

test("a saved file's summary is asked for at its revision, and one of the wrong length is not used", async () => {
	let peaks = new Float32Array([0.5, 1]);
	const server = fakeServer(() => new Response(peaks, { headers: shape }));
	try {
		const file = new RemoteMediaFile({
			name: "take.mp4", type: "video/mp4", size: 10, lastModified: 0, url: "/api/storage/projects/p/media/m", revision: "r1",
		});
		const read = await serverWaveforms.read(file, 1, signal);
		expect(read).toMatchObject({ sampleRate: 48_000, totalSamples: 200, bucketSize: 128 });
		expect([...read!.amplitudes]).toEqual([0.5, 1]);
		expect(server.requests[0].url).toBe("http://localhost/api/storage/projects/p/media/m/waveform/1");
		expect(server.requests[0].headers.get("X-Media-Revision")).toBe("r1");
		peaks = new Float32Array([0.5]);
		expect(await serverWaveforms.read(file, 1, signal)).toBeNull();
		// A file in this browser is read from itself.
		expect(await serverWaveforms.read(new File(["x"], "take.mp4"), 0, signal)).toBeNull();
		expect(server.requests).toHaveLength(2);
	} finally {
		server.restore();
	}
});

test("a summary made from a file being uploaded is saved once the upload is recorded", async () => {
	let status = 204;
	const server = fakeServer(() => new Response(null, { status }));
	try {
		const file = new File(["x"], "take.mp4");
		const peaks = { sampleRate: 48_000, totalSamples: 300, bucketSize: 128, amplitudes: new Float32Array([0.1, 0.2, 0.3]) };
		const shared = serverWaveforms.share(file, 2, peaks);
		await Bun.sleep(0);
		expect(server.requests).toHaveLength(0);
		recordMediaFileVersion(file, "r2", "/api/storage/projects/p/media/m");
		expect(await shared).toBe(true);
		const [sent] = server.requests;
		expect(sent.method).toBe("PUT");
		expect(sent.url).toBe("http://localhost/api/storage/projects/p/media/m/waveform/2");
		expect(Object.fromEntries(sent.headers)).toMatchObject({
			"x-media-revision": "r2", "x-waveform-sample-rate": "48000", "x-waveform-total-samples": "300", "x-waveform-bucket-size": "128",
		});
		expect([...new Float32Array(await sent.arrayBuffer())]).toEqual([...peaks.amplitudes]);

		// A server that cannot take it now is asked again another time; one that refuses it never is.
		const saved = new RemoteMediaFile({ name: "take.mp4", type: "video/mp4", size: 1, lastModified: 0, url: "/m", revision: "r3" });
		status = 503;
		expect(await serverWaveforms.share(saved, 0, peaks)).toBe(false);
		status = 409;
		expect(await serverWaveforms.share(saved, 0, peaks)).toBe(true);
	} finally {
		server.restore();
	}
});
