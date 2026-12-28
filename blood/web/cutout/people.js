// People, cut out by a program of the person's own (server/matte-http.js). It gets the video with pictures at even times
// and answers a matte with the same; here each picture of the film gets the one at its time. A task as those in tasks.js.
import { sizeOf } from "./film.js";

/** The program is given one of these where the film is that fast, and the pictures of both then stand at the same times. */
const RATES = [24000 / 1001, 24, 25, 30000 / 1001, 30, 48, 50, 60000 / 1001, 60];
/** For the first look so many seconds are enough. */
const GLANCE = 0.5;

/** Waits for the matte: the server answers 202 for as long as the program works. */
export async function matteFrom(address, asked, ask = fetch) {
	for (;;) {
		const answer = await ask(address, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(asked) });
		if (answer.status === 202) continue;
		if (answer.status === 200) return answer.blob();
		throw Error((await answer.json().catch(() => ({}))).why ?? `The editor's server answers ${answer.status}.`);
	}
}

/**
 * How many pictures a second the program gets for a film whose pictures begin at `times`: as many as the film has, so that
 * both begin together. Where the gaps differ, or it is faster, 60: each picture has a place of its own then.
 */
export function rateOf(times) {
	const all = [...times].sort((a, b) => a - b);
	const rate = (all.length - 1) / (all.at(-1) - all[0]);
	if (!(rate > 0 && rate <= 60.1)) return rate > 60 ? 60 : 30;
	// A file may write its times in whole thousandths.
	if (all.some((time, i) => i > 0 && Math.abs(time - all[i - 1] - 1 / rate) > 0.0021)) return 60;
	const near = RATES.reduce((a, b) => (Math.abs(b - rate) < Math.abs(a - rate) ? b : a));
	return Math.abs(near - rate) < 0.004 * near ? near : Math.max(1, rate);
}

/** When the pictures of a part of the film begin, of a long part the first few thousand. */
async function timesOf(media, film, from, to) {
	const sink = new media.EncodedPacketSink(film.track);
	const times = [];
	for await (const { timestamp } of sink.packets((await sink.getPacket(from)) ?? undefined, undefined, { metadataOnly: true })) {
		// They come in the order they are read, which is not that of time.
		if (timestamp > to + 0.5 || times.length > 3000) break;
		times.push(timestamp);
	}
	return times.sort((a, b) => a - b).filter((time, i, all) => time <= to && i < all.length - (times.length > 3000 ? 8 : 0));
}

export class People {
	/** `address`: where the server takes the message for this file. */
	constructor(media, film, address) {
		Object.assign(this, { media, film, address });
	}

	/** The matte for one look. */
	async glance(time) {
		await this.ready(time, Math.min(time + GLANCE, this.film.isStill ? 0 : this.film.end));
	}

	async ready(from, to) {
		this.close();
		const { film, media } = this;
		let asked = { kind: "image" };
		if (!film.isStill) {
			const first = await film.at(from);
			this.first = first.time;
			first.close();
			// Half a thousandth earlier, so that this picture is the first one there.
			asked = { kind: "video", from: Math.max(0, this.first - 0.0005), until: to, rate: rateOf(await timesOf(media, film, this.first, to)) };
		}
		const input = (this.input = new media.Input({ formats: media.ALL_FORMATS, source: new media.BlobSource(await matteFrom(this.address, asked)) }));
		const track = await input.getPrimaryVideoTrack();
		if (!track || !(await track.canDecode())) throw Error("The matte of the program can't be read. H.264 in an MP4 is the safe choice.");
		this.track = track;
		this.begin = await track.getFirstTimestamp();
		this.pictures = new media.VideoSampleSink(track).samples();
		this.near = null;
		this.next = (await this.pictures.next()).value ?? null;
		// Of a picture the matte is a second long, and its middle counts.
		if (film.isStill) this.first = -(await track.computeDuration()) / 2;
	}

	viewAt() {
		return { left: 0, top: 0, width: this.film.width, height: this.film.height };
	}

	async perSecond() {
		return 0;
	}

	/** One after the other: the matte is read forwards. */
	#line = Promise.resolve();
	start(frame, view) {
		const raw = this.#line.then(() => this.#at(frame.time - this.first));
		this.#line = raw.catch(() => {});
		return { view, raw };
	}

	async finish({ view }, raw) {
		return { ...raw, view };
	}

	/** The picture of the matte nearest to a second of it. */
	async #at(time) {
		const off = (sample) => Math.abs(sample.timestamp - this.begin - time);
		while (this.next && (!this.near || off(this.next) <= off(this.near))) {
			this.near?.close();
			this.near = this.next;
			this.next = (await this.pictures.next()).value ?? null;
		}
		if (!this.near) throw Error("The matte of the program has no picture.");
		const { width, height } = sizeOf(this.film);
		this.ink ??= new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
		this.near.draw(this.ink, 0, 0, width, height);
		const { data } = this.ink.getImageData(0, 0, width, height);
		return { data: Uint8Array.from({ length: width * height }, (_, i) => data[4 * i]), width, height };
	}

	close() {
		this.near?.close();
		this.next?.close();
		this.near = this.next = null;
		void this.pictures?.return();
		this.input?.dispose();
	}
}
