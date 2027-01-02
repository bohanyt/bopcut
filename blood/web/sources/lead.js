// The silence a browser puts before a sound it packs. The AAC encoder of a Mac puts 44 milliseconds there and the file says
// nothing of them, so that in every player all is heard later than its picture shows, by more than one picture. What is
// packed on Windows has none. So it is measured here, once, and an export leaves it out.

import { ALL_FORMATS, AudioBufferSink, AudioBufferSource, BufferSource, BufferTarget, Input, Mp4OutputFormat, Output } from "mediabunny";

/** An AAC packet holds so many samples. */
const PACKET = 1024;
/** Where the click of the measuring begins and how long it lasts, in parts of a second. */
const [CLICK, LASTS] = [0.25, 0.002];
/** Less than this many samples is no lead: a click that was packed is not as sharp as before. */
const SHARP = 48;

const leads = new Map();

/** How many samples of silence this browser puts before an AAC of this rate and these bits a second. */
export function leadOf(rate, bitrate) {
	const key = `${rate} ${bitrate}`;
	if (!leads.has(key))
		leads.set(
			key,
			measured(rate, bitrate).catch((error) => {
				console.info(`The silence before a sound could not be measured: ${error.message}`);
				return 0;
			}),
		);
	return leads.get(key);
}

/** Packs a click, and looks where it is in the file. */
async function measured(rate, bitrate) {
	const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
	const source = new AudioBufferSource({ codec: "aac", bitrate });
	output.addAudioTrack(source);
	await output.start();
	const click = new AudioBuffer({ length: rate / 2, numberOfChannels: 2, sampleRate: rate });
	const at = Math.round(rate * CLICK);
	for (const side of [0, 1]) click.getChannelData(side).fill(0.8, at, at + Math.round(rate * LASTS));
	await source.add(click);
	source.close();
	await output.finalize();
	const input = new Input({ formats: ALL_FORMATS, source: new BufferSource(output.target.buffer) });
	try {
		const heard = [];
		for await (const { buffer, timestamp } of new AudioBufferSink(await input.getPrimaryAudioTrack()).buffers()) {
			const from = Math.round(timestamp * rate);
			buffer.getChannelData(0).forEach((value, i) => (heard[from + i] = Math.abs(value)));
		}
		const half = heard.reduce((most, value) => Math.max(most, value), 0) / 2;
		const lead = half > 0.1 ? heard.findIndex((value) => value >= half) - at : 0;
		return lead > SHARP ? lead : 0;
	} finally {
		input.dispose();
	}
}

/**
 * Lets the packets before the sound itself not get into the file of `output`, and the others begin as much sooner. Only
 * whole packets can be left out: what is answered, if anything, has to be packed first and makes the silence that long.
 */
export function withoutLead(output, lead, rate) {
	const cut = Math.ceil(lead / PACKET) * PACKET;
	const muxer = output._muxer;
	const add = muxer.addEncodedAudioPacket.bind(muxer);
	// What the encoder says of the sound comes with its first packet.
	let about = null;
	muxer.addEncodedAudioPacket = async (track, packet, meta) => {
		about ??= meta;
		const at = packet.timestamp - cut / rate;
		if (at < -0.5 / rate) return;
		await add(track, packet.clone({ timestamp: Math.max(0, at) }), about ?? meta);
		about = meta;
	};
	return cut > lead ? new AudioBuffer({ length: cut - lead, numberOfChannels: 2, sampleRate: rate }) : null;
}
