import { expect, test } from "bun:test";
import { readAudioDuration } from "./mediabunny";

/** MP3 frames at 44.1 kHz: 32 kbit/s for the quiet part, 320 for the loud one, and no header that tells the length. */
function mp3(quiet: number, loud: number): File {
	const frame = (index: number, kbits: number) => {
		const bytes = new Uint8Array(Math.floor((144 * kbits * 1000) / 44_100));
		bytes.set([0xff, 0xfb, index << 4, 0]);
		return bytes;
	};
	return new File([...Array.from({ length: quiet }, () => frame(1, 32)), ...Array.from({ length: loud }, () => frame(14, 320))], "take.mp3", { type: "audio/mpeg" });
}

test("an MP3 without a length in it is counted to its end, not guessed from its quiet start", async () => {
	expect(await readAudioDuration({ file: mp3(100, 300), guessed: true })).toBeCloseTo((400 * 1152) / 44_100, 2);
});

test("of a format that says its length, the player is asked", async () => {
	const samples = 8000, wav = new DataView(new ArrayBuffer(44 + samples));
	const word = (at: number, text: string) => [...text].forEach((letter, i) => wav.setUint8(at + i, letter.charCodeAt(0)));
	word(0, "RIFF"); wav.setUint32(4, 36 + samples, true); word(8, "WAVEfmt "); wav.setUint32(16, 16, true); wav.setUint16(20, 1, true); wav.setUint16(22, 1, true);
	wav.setUint32(24, 8000, true); wav.setUint32(28, 8000, true); wav.setUint16(32, 1, true); wav.setUint16(34, 8, true); word(36, "data"); wav.setUint32(40, samples, true);
	const file = new File([wav.buffer as ArrayBuffer], "take.wav", { type: "audio/wav" });
	expect(await readAudioDuration({ file, guessed: true })).toBeNaN();
	expect(await readAudioDuration({ file })).toBeCloseTo(1, 3);
});
