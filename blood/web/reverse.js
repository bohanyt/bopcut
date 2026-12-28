// Makes the backwards files the interface asks for (`Wish` in editor/clip_edits.blood). A browser can read
// a sound whole and turn it around. A video would have to be encoded again, which it can't do yet.
import { learn, onFrame, report, send, wishes } from "./bridge.js";
import { media } from "./media.js";

const RATE = 48_000;
const CHANNELS = 2;
/** Both the read sound and the new one are in memory: 23 MB for every minute of the first. */
const LONGEST = 10 * 60;
const MOST_BYTES = 300e6;

let last = 0;
/** The backwards file of each file and the other way round, so that twice backwards is the first one again. */
const partners = new Map();

export function grantWishes() {
	onFrame(({ state }) => {
		if (state.wishes === last) return;
		const before = last;
		last = state.wishes;
		// The listener is called in the middle of a frame.
		setTimeout(() => {
			for (const wish of wishes()) if (wish.ticket > before) grant(wish);
		});
	});
}

async function grant({ ticket, media: id }) {
	try {
		const project = report()?.opened;
		const partner = partners.get(id);
		const known = media.get(partner)?.info;
		const made = known ? null : await backwards(media.get(id));
		if (report()?.opened !== project) {
			// Another project was opened meanwhile.
			if (made) URL.revokeObjectURL(made.url);
			return;
		}
		if (made) {
			partners.set(id, made.id);
			partners.set(made.id, id);
			learn(made.name);
		}
		send({ kind: "reversed", ticket, media: known ?? media.add(made) });
	} catch (error) {
		send({ kind: "notReversed", ticket, why: error.message });
	}
}

/** What `media.add` needs for the same sound backwards. It is just as long. */
async function backwards(file) {
	if (!file?.url) throw Error("its file is not open");
	if (file.seconds > LONGEST) throw Error("it is longer than 10 minutes");
	// The sound taken out of a video still plays the video's file.
	const response = await fetch(file.url);
	if (response.headers.get("content-length") > MOST_BYTES)
		throw Error("its file is too large");
	const bytes = await response.arrayBuffer();
	const reader = new OfflineAudioContext(CHANNELS, 1, RATE);
	const sound = await reader.decodeAudioData(bytes).catch(() => {
		throw Error("the browser can’t read it");
	});
	const length = Math.round(file.seconds * RATE);
	const channels = Array.from(
		{ length: Math.min(sound.numberOfChannels, CHANNELS) },
		(_, i) => sound.getChannelData(i),
	);
	return {
		id: crypto.randomUUID(),
		name: `${file.info.name} (backwards)`,
		what: "sound",
		seconds: file.seconds,
		url: URL.createObjectURL(wav(channels, length)),
	};
}

/** A WAV file of 16 bits with the first `length` samples of `channels`, the last one first. */
function wav(channels, length) {
	const frame = 2 * channels.length;
	const header = new DataView(new ArrayBuffer(44));
	const write = (at, letters) =>
		[...letters].forEach((c, i) => header.setUint8(at + i, c.charCodeAt(0)));
	write(0, "RIFF");
	header.setUint32(4, 36 + length * frame, true);
	write(8, "WAVEfmt ");
	header.setUint32(16, 16, true);
	header.setUint16(20, 1, true);
	header.setUint16(22, channels.length, true);
	header.setUint32(24, RATE, true);
	header.setUint32(28, RATE * frame, true);
	header.setUint16(32, frame, true);
	header.setUint16(34, 16, true);
	write(36, "data");
	header.setUint32(40, length * frame, true);
	const samples = new Int16Array(length * channels.length);
	channels.forEach((from, c) => {
		// A sound can be a little shorter than its file says.
		for (let i = 0; i < length; i++) {
			const sample = Math.max(-1, Math.min(1, from[length - 1 - i] ?? 0));
			samples[i * channels.length + c] = Math.round(sample * 32767);
		}
	});
	return new Blob([header, samples], { type: "audio/wav" });
}
