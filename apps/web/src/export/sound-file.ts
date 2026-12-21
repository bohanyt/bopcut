import { AudioBufferSource, Output, WavOutputFormat } from "mediabunny";
import { createExportOutput } from "./output-file";

/**
 * The timeline's sound as a WAV file (16-bit), from the blocks an export mixes. It goes to a file on disk as it
 * is mixed, like a video; `onProgress` gets the share that is in it (of `frames` samples).
 */
export async function writeSoundFile({ first, blocks, frames, signal, onProgress }: {
	first: AudioBuffer;
	blocks: AsyncGenerator<AudioBuffer, void, unknown>;
	frames: number;
	signal: AbortSignal;
	onProgress?: (share: number) => void;
}): Promise<Blob | null> {
	const sink = await createExportOutput({ extension: "wav" });
	const output = new Output({ format: new WavOutputFormat(), target: sink.target });
	try {
		signal.throwIfAborted();
		const source = new AudioBufferSource({ codec: "pcm-s16" });
		output.addAudioTrack(source);
		await output.start();
		let written = 0;
		for (let block: AudioBuffer | undefined = first; block; ) {
			await source.add(block);
			signal.throwIfAborted();
			written += block.length;
			onProgress?.(Math.min(1, written / frames));
			const next: IteratorResult<AudioBuffer, void> = await blocks.next();
			block = next.done ? undefined : next.value;
		}
		source.close();
		await output.finalize();
		signal.throwIfAborted();
		return await sink.file();
	} catch (error) {
		void sink.discard(output.cancel().catch(() => {}));
		throw error;
	}
}
