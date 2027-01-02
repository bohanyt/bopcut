// The file reader's frames, with fewer of them waiting. By itself it hands a decoder forty packets before the first
// frame is back, and the frames of all of them are held until somebody takes them: of a picture of 3840 by 2160 those
// are half a gigabyte for one clip. Here a packet goes in when there is room for its frame.
//
//   const sink = new LeanSink(track);          // one for each run of `samples`
//   for await (const frame of sink.samples(start)) { sink.took(frame); … }
//   sink.stop();                               // when it is left before its end

import { VideoSampleSink } from "mediabunny";
import { after } from "./clock.js";

/** So many frames are on their way or wait to be taken. Decoders work on some at once, and hold some back that lean on later ones. */
export const WAITING = 8;
/** Milliseconds between two looks at a decoder that has all it was given and has not answered. */
const LOOK = 4;

export class LeanSink extends VideoSampleSink {
	#start = 0;
	#end = Infinity;
	/** Packets the decoder got whose frames are not back, and frames that are back and not taken. */
	#inside = 0;
	#ready = 0;
	#decoder = null;
	#isOver = false;
	#wake = () => {};
	/** When the decoder gave a frame last, on the clock of the page; also one that is only on the way. */
	heard = 0;

	samples(start = 0, end = Infinity) {
		this.#start = start;
		this.#end = end;
		return super.samples(start, end);
	}

	/** A frame was taken: there is room for another one. */
	took(frame) {
		if (frame.timestamp >= this.#start) this.#ready = Math.max(0, this.#ready - 1);
		this.#wake();
	}

	stop() {
		this.#isOver = true;
		this.#wake();
	}

	async _createDecoder(came, failed) {
		this.#decoder = await super._createDecoder((frame) => {
			this.#inside = Math.max(0, this.#inside - 1);
			this.heard = performance.now();
			// Those before the start are only decoded on the way there. One at the end is not handed on, and is the last.
			if (frame.timestamp >= this.#end) this.#isOver = true;
			else if (frame.timestamp >= this.#start) this.#ready++;
			came(frame);
			this.#wake();
		}, failed);
		return this.#decoder;
	}

	_createPacketSink() {
		const sink = super._createPacketSink();
		// When a file is closed or fails in the middle of a read, the reader leaves its decoder open.
		const closing = async (work) => {
			try {
				return await work;
			} catch (e) {
				this.#close();
				throw e;
			}
		};
		for (const name of ["getKeyPacket", "getFirstKeyPacket"]) {
			const get = sink[name].bind(sink);
			sink[name] = (...from) => closing(get(...from));
		}
		const packets = sink.packets.bind(sink);
		sink.packets = (...from) => this.#asWanted(packets(...from));
		return sink;
	}

	#close() {
		try {
			this.#decoder?.close();
		} catch {
			// It is closed already.
		}
	}

	async *#asWanted(packets) {
		try {
			for await (const packet of packets) {
				while (!this.#isOver && this.#ready + this.#inside >= WAITING) {
					// Nothing to take, and the decoder has begun with all it has: it needs more before it answers.
					if (!this.#ready && !this.#decoder.getDecodeQueueSize()) break;
					let callOff = null;
					await new Promise((done) => {
						this.#wake = done;
						if (!this.#ready) callOff = after(LOOK, done);
					});
					callOff?.();
				}
				if (this.#isOver) return;
				this.#inside++;
				yield packet;
			}
		} catch (e) {
			this.#close();
			throw e;
		} finally {
			packets.return();
		}
	}
}
