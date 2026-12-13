import { expect, test } from "bun:test";
import { chunkProgressStreamer, transcriptionChunkCount } from "./progress";

/** The windows transformers.js's chunked Whisper walks (pipelines.js `_call_whisper`), counted. */
function walkedWindows({ samples, sampleRate, chunkSeconds, strideSeconds }: { samples: number; sampleRate: number; chunkSeconds: number; strideSeconds: number }) {
	const window = sampleRate * chunkSeconds;
	const jump = window - 2 * sampleRate * strideSeconds;
	let offset = 0;
	let count = 0;
	while (true) {
		count++;
		if (offset + window >= samples) return count;
		offset += jump;
	}
}

test("the windows counted are the ones the model walks (#1647)", () => {
	const sampleRate = 16000;
	expect(transcriptionChunkCount({ samples: 16 })).toBe(1);
	expect(transcriptionChunkCount({ samples: 30 * sampleRate })).toBe(1);
	expect(transcriptionChunkCount({ samples: 30 * sampleRate + 1 })).toBe(2);
	expect(transcriptionChunkCount({ samples: 70 * sampleRate })).toBe(3);
	for (const seconds of [0, 1, 29.99, 30, 30.01, 50, 50.01, 70, 123.4, 3600]) {
		const samples = Math.round(seconds * sampleRate);
		expect(transcriptionChunkCount({ samples })).toBe(walkedWindows({ samples, sampleRate, chunkSeconds: 30, strideSeconds: 5 }));
	}
});

test("each window heard reports the whole percent done, once per change (#1647)", () => {
	const reported: number[] = [];
	const streamer = chunkProgressStreamer({ total: 3, onProgress: (percent) => reported.push(percent) });
	// As generation does it: tokens are put while a window is heard, then the window ends.
	for (let window = 0; window < 3; window++) {
		streamer.put();
		streamer.put();
		streamer.end();
	}
	expect(reported).toEqual([33, 66, 100]);
	// More windows than counted never pass 100 or repeat it.
	streamer.end();
	expect(reported).toEqual([33, 66, 100]);
	const many: number[] = [];
	const fine = chunkProgressStreamer({ total: 300, onProgress: (percent) => many.push(percent) });
	for (let window = 0; window < 300; window++) fine.end();
	// Every whole percent once, in order.
	expect(many).toEqual(Array.from({ length: 101 }, (_, percent) => percent));
});
