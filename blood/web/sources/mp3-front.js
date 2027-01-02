// An MP3 begins with a few hundredths of a second that belong to how it was packed and not to the sound. Most files say
// how many samples that is, in a frame of its own before the sound. A browser's own player leaves them out.

/** What unpacking adds to what the file says, in samples. */
const UNPACKS = 529;

const word = (bytes, at) => String.fromCharCode(...bytes.subarray(at, at + 4));

/** How many samples to leave out, read from the first frame of an MP3: 0 where it does not say. */
export function frontOf(frame) {
	if (frame.length < 200 || frame[0] !== 0xff || (frame[1] & 0xe0) !== 0xe0) return 0;
	const isFirstKind = (frame[1] & 0x18) === 0x18;
	const isMono = frame[3] >> 6 === 3;
	// It stands where the sides of the sound would be described.
	let at = 4 + (isFirstKind ? (isMono ? 17 : 32) : isMono ? 9 : 17);
	if (!/^(Xing|Info)$/.test(word(frame, at))) return 0;
	const has = frame[at + 7];
	at += 8 + (has & 1 ? 4 : 0) + (has & 2 ? 4 : 0) + (has & 4 ? 100 : 0) + (has & 8 ? 4 : 0);
	// Who packed it, in letters; then numbers of theirs, and among them this one of 12 bits.
	if (!/^[A-Z]/.test(word(frame, at))) return 0;
	const front = (frame[at + 21] << 4) | (frame[at + 22] >> 4);
	return front ? front + UNPACKS : 0;
}

/** The same for the file at an address. */
export async function mp3Front(address) {
	const part = async (from, count) => {
		const response = await fetch(address, { headers: { Range: `bytes=${from}-${from + count - 1}` } });
		const skip = response.status === 206 ? 0 : from;
		const out = new Uint8Array(count);
		let got = -skip;
		const reader = response.body.getReader();
		while (response.ok && got < count) {
			const { done, value } = await reader.read();
			if (done) break;
			const inside = value.subarray(Math.max(0, -got), count - got);
			if (got + value.length > 0) out.set(inside, Math.max(0, got));
			got += value.length;
		}
		reader.cancel().catch(() => {});
		return out.subarray(0, Math.max(0, Math.min(count, got)));
	};
	try {
		let from = 0;
		// Names and a picture stand before the sound, each with its length in four times seven bits.
		for (let tries = 0; tries < 4; tries++) {
			const head = await part(from, 1024);
			if (head.length < 10 || word(head, 0).slice(0, 3) !== "ID3") return frontOf(head);
			from += 10 + head.subarray(6, 10).reduce((sum, seven) => sum * 128 + (seven & 127), 0) + (head[5] & 16 ? 10 : 0);
		}
	} catch {
		// It is heard a hair later then.
	}
	return 0;
}
