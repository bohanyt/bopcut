// The page of the `show` checks: opens real projects through the module of `reel` and uses the calls a page has.

import { openFilm, Show } from "../../web/sources/show.js";
import { Videos } from "../../web/sources/video.js";
import { address, framesOf, goesOn, kept, limited, soundOf, TICKS } from "./readers.js";

const report = { ready: false };
window.check = report;
window.addEventListener("error", (e) => (report.error ??= String(e.message)));

const BARS = 12;
const canvas = document.getElementById("film");

// The software card of the checks shows a canvas but does not let a page draw it on another one, so the canvas is
// read by copying its texture: for that its settings are given one more use, and its device is remembered.
const devices = new WeakMap();
const { configure } = GPUCanvasContext.prototype;
GPUCanvasContext.prototype.configure = function (settings) {
	devices.set(this, settings.device);
	return configure.call(this, { ...settings, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
};
/** The pixels of a WebGPU canvas. To be called right after it was drawn, before anything is waited for. */
async function pixels(canvas) {
	const context = canvas.getContext("webgpu");
	const device = devices.get(context);
	const texture = context.getCurrentTexture();
	const { width, height, format } = texture;
	const row = Math.ceil((width * 4) / 256) * 256;
	const buffer = device.createBuffer({ size: row * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
	const encoder = device.createCommandEncoder();
	encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: row }, [width, height]);
	device.queue.submit([encoder.finish()]);
	await buffer.mapAsync(GPUMapMode.READ);
	const from = new Uint8Array(buffer.getMappedRange());
	const image = new ImageData(width, height);
	for (let y = 0; y < height; y++) image.data.set(from.subarray(y * row, y * row + width * 4), y * width * 4);
	buffer.destroy();
	if (format.startsWith("bgra")) for (let i = 0; i < image.data.length; i += 4) [image.data[i], image.data[i + 2]] = [image.data[i + 2], image.data[i]];
	return image;
}
/** What `seen` says of a WebGPU canvas, at the same moment. */
const shown = async (canvas) => judged(await pixels(canvas));
let eye = null;
function seen(image) {
	const { width, height } = image;
	if (!eye || eye.canvas.width !== width || eye.canvas.height !== height) eye = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
	eye.clearRect(0, 0, width, height);
	eye.drawImage(image, 0, 0);
	return judged(eye.getImageData(0, 0, width, height));
}

const numberIn = (image) => seen(image).n;

/** The number the video in a picture carries, and how many points of the text's place are green: the lower fifth, the middle half. */
function judged({ width, height, data }) {
	const row = Math.floor(height * 0.3) * width;
	let n = 0;
	for (let i = 0; i < BARS; i++) if (data[(row + Math.floor(((i + 0.5) / BARS) * width)) * 4] > 128) n += 1 << i;
	let green = 0;
	for (let y = Math.floor(height * 0.8); y < height; y++)
		for (let x = Math.floor(width * 0.25); x < width * 0.75; x++) {
			const i = (y * width + x) * 4;
			if (data[i + 1] > 150 && data[i] < 100 && data[i + 2] < 100) green++;
		}
	return { n, green };
}

async function pngOf(image) {
	const flat = new OffscreenCanvas(image.width, image.height);
	flat.getContext("2d").drawImage(image, 0, 0);
	return new Uint8Array(await (await flat.convertToBlob()).arrayBuffer());
}

let wasm = null;
async function module() {
	if (wasm) return wasm;
	const { instance } = await WebAssembly.instantiateStreaming(fetch("/scratch/core.wasm"), {});
	instance.exports._initialize?.();
	return (wasm = instance.exports);
}

let show = null;
let film = null;
let listen = () => {};
const told = [];
const next = (kind, seconds = 10) =>
	new Promise((done, fail) => {
		const timer = setTimeout(() => fail(Error(`never told of "${kind}"`)), seconds * 1000);
		const before = listen;
		listen = (one) => {
			before(one);
			if (one.kind !== kind) return;
			clearTimeout(timer);
			listen = before;
			done(one);
		};
	});

/**
 * Waits until a film that stands still shows a second of it whole, each video with its own frame, and says what is missing
 * when nothing comes for a minute. `ms`: and has done so for a moment, as another picture may follow.
 */
const whole = async (film, seconds, ms = 60) => {
	const began = performance.now();
	for (let since = null; since === null || performance.now() - since < ms; await pause(20)) {
		if (performance.now() - began > 60000) throw Error(`second ${seconds} never gets whole: ${JSON.stringify(film.waits)}`);
		const { shown, behind, left, isWaiting } = film.waits;
		const isThere = Math.abs(shown - seconds) < 1 / 30 && !behind && !isWaiting && left.sources + left.spaces === 0;
		since = isThere ? (since ?? performance.now()) : null;
	}
};

/** `own`: the canvas gets the size of the film, as on the page, so that places on it can be compared with a still. */
report.open = ({ text, files, own = false }) =>
	limited(
		(async () => {
			film = openFilm(await module(), text, { files });
			if (own) [canvas.width, canvas.height] = [film.width, film.height];
			show = await Show.open({ canvas, film, address, told: (one) => (told.push(one.kind), listen(one)) });
			return { width: film.width, height: film.height, fps: film.fps, seconds: film.seconds };
		})(),
	);

/** Exact pictures of these seconds. */
report.stills = (times, more = {}) =>
	limited(
		(async () => {
			const out = [];
			for (const seconds of times) {
				goesOn();
				const image = await show.still({ seconds, ...more });
				out.push({ ...seen(image), width: image.width });
				if (out.length === 8) await kept("still.png", await pngOf(image));
				image.close();
			}
			return { pictures: out, notes: show.notes };
		})(),
	);

/** What the canvas shows after `at`, once the video had time to come: the last picture that was told of. */
report.at = (times) =>
	limited(
		(async () => {
			const out = [];
			for (const seconds of times) {
				goesOn();
				let last = null;
				listen = (one) => one.kind === "picture" && (last = shown(canvas));
				show.at(seconds);
				await whole(show, seconds);
				out.push(await last);
			}
			listen = () => {};
			return out;
		})(),
	);

/** Plays from one second to the end or to another: what each picture showed, when. `edit` changes the project in the middle. */
/** Plays from a second to its end or to `to`. `enough`: `{ after, count, most }`, a busy computer that has not shown so many pictures after that second by then plays on, until `most`. */
report.play = ({ from, to = null, edit = null, editAt = 0, enough = null }) =>
	limited(
		(async () => {
			const pictures = [];
			let left = 0;
			listen = (one) => {
				if (one.kind !== "picture" || !show.playing) return;
				if (show.stats.left.sources) left++;
				pictures.push([one.seconds, show.time, shown(canvas)]);
			};
			const began = performance.now();
			const ended = to === null ? next("ended", 30) : null;
			await show.play(from);
			const started = performance.now() - began;
			let edited = !edit;
			if (ended) await ended;
			else
				while (show.time < to || (enough && show.time < enough.most && pictures.filter(([at]) => at > enough.after).length < enough.count)) {
					await new Promise((done) => setTimeout(done, 10));
					if (!edited && show.time >= editAt) {
						edited = true;
						film.open(edit);
						show.changed();
					}
				}
			const stoppedAt = show.stop();
			listen = () => {};
			for (const picture of pictures) picture[2] = await picture[2];
			return { pictures, left, started: Math.round(started), stoppedAt, late: show.stats.late, playing: show.playing, notes: show.notes };
		})(),
	);

// Decoders that begin while `isHeld` is set get nothing to do before it is let go: so a video is late on purpose.
let isHeld = false;
const waiting = [];
const slow = new WeakSet();
const { configure: begin, decode, flush } = VideoDecoder.prototype;
VideoDecoder.prototype.configure = function (...given) {
	if (isHeld) slow.add(this);
	return begin.apply(this, given);
};
VideoDecoder.prototype.decode = function (chunk) {
	if (!isHeld || !slow.has(this)) return decode.call(this, chunk);
	waiting.push(() => this.state === "configured" && decode.call(this, chunk));
};
VideoDecoder.prototype.flush = function () {
	if (!isHeld || !slow.has(this)) return flush.call(this);
	return new Promise((done, fail) => waiting.push(() => this.state === "configured" && flush.call(this).then(done, fail)));
};
const letGo = () => {
	isHeld = false;
	for (const go of waiting.splice(0)) go();
};
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/**
 * Plays a film whose next video is not decoded before the second `release`: what each picture showed, by its bars and at
 * `points`, shares of the picture. `small`: the colours left and right of the small picture that somebody has of any
 * file. `stopAt`: it is stopped there instead, and then asked for another moment. `written`: what is exported after it.
 */
report.late = ({ text, files, release = null, to = null, stopAt = null, after = null, points = [], small = null, written = null }) =>
	limited(
		(async () => {
			const canvas = Object.assign(document.createElement("canvas"), { width: 640, height: 360 });
			const made = openFilm(await module(), text, { files });
			const image = Object.assign(document.createElement("canvas"), { width: 128, height: 72 });
			const ink = image.getContext("2d");
			for (const [i, color] of (small ?? []).entries()) {
				ink.fillStyle = color;
				ink.fillRect(i * 64, 0, 64, 72);
			}
			let asks = 0;
			const near = (_, seconds) => (asks++, { image, seconds: seconds + 0.4 });
			let seen = [];
			let second = null;
			second = await Show.open({ canvas, film: made, address, near: small ? near : undefined, told: ({ kind, seconds }) => kind === "picture" && second && seen.push([seconds, second.stats.standIns, pixels(canvas), performance.now()]) });
			const read = async () => {
				const list = seen;
				seen = [];
				const out = [];
				for (const [seconds, standIns, picture, clock] of list) {
					const shot = await picture;
					const { width, height, data } = shot;
					out.push({ seconds, standIns, clock, n: judged(shot).n, colors: points.map(([u, v]) => [...data.subarray((Math.floor(v * height) * width + Math.floor(u * width)) * 4).subarray(0, 3)]) });
				}
				return out;
			};
			second.at(0);
			await pause(600);
			seen = [];
			isHeld = true;
			await second.play(0);
			const out = {};
			if (stopAt !== null) {
				while (second.time < stopAt) await pause(10);
				const stopped = second.stop();
				out.played = await read();
				// As a page does, which knows of the last picture.
				second.at(stopped - 0.03);
				await pause(300);
				second.resize(320, 180);
				out.stopped = await read();
				second.at(after);
				await pause(300);
				out.moved = await read();
				letGo();
				await pause(900);
			} else {
				// A busy computer has not drawn enough by then: the video comes when it has.
				const most = made.seconds - 0.7;
				while (second.time < release || (second.time < most && seen.filter(([at]) => at >= release - 0.6).length < 3)) await pause(10);
				out.released = second.time;
				letGo();
				while (second.playing && second.time < out.released + to - release) await pause(10);
				out.at = second.stop();
				out.played = await read();
				// It went to its end, where there is no picture any more: the one before it is looked at.
				if (out.at >= made.seconds) out.at = made.seconds - 0.1;
				// As a page does: the canvas has the last picture before it was stopped.
				second.at(out.at);
				await whole(second, out.at);
				second.resize(320, 180);
			}
			out.end = (await read()).at(-1);
			out.asks = asks;
			if (written) {
				isHeld = true;
				setTimeout(letGo, 1200);
				const film = await second.export({ ...written, sound: false });
				await kept("late.mp4", film.bytes);
				out.written = (await framesOf("out/late.mp4", written.times)).numbers;
				isHeld = true;
				setTimeout(letGo, 700);
				const still = await second.still({ seconds: written.from + 0.2 });
				out.still = numberIn(still);
				still.close();
				out.asksAfter = asks;
			}
			out.notes = second.notes;
			second.close();
			made.close();
			return out;
		})().finally(letGo),
	);

/** Plays over its end while the browser asks for no picture, as on a page that is held up, and stops before the next one: where it stands then. */
report.overrun = ({ from }) =>
	limited(
		(async () => {
			const own = window.requestAnimationFrame;
			window.requestAnimationFrame = () => 0;
			try {
				await show.play(from);
				while (show.time < film.seconds) await pause(20);
				await pause(200);
				const at = show.time;
				return { at, stopped: show.stop(), seconds: film.seconds };
			} finally {
				window.requestAnimationFrame = own;
			}
		})(),
	);

/** Another text of the project, shown at once. */
report.edit = (text) => {
	film.open(text);
	show.changed();
};

/** Writes the film with the call of a page, while the preview is moved about, and reads it again. */
report.export = ({ name, times, seconds, ...more }) =>
	limited(
		(async () => {
			const shares = [];
			const began = performance.now();
			let moves = 0;
			const timer = setInterval(() => show.at((moves++ % 20) / 10), 60);
			const made = await show.export({ progress: (share) => shares.push(share), ...more }).finally(() => clearInterval(timer));
			const ms = Math.round(performance.now() - began);
			await kept(name, made.bytes);
			const frames = await framesOf(`out/${name}`, times);
			const sound = seconds ? await soundOf(`out/${name}`, seconds) : null;
			return { made: { ...made, bytes: made.bytes.byteLength }, ms, moves, last: shares.at(-1), frames, rms: sound?.rms, heard: sound?.info };
		})(),
	);

/** An export that is stopped: how it ends, and that the preview still draws. */
report.stopped = () =>
	limited(
		(async () => {
			const stop = new AbortController();
			let failure = null;
			await show.export({ signal: stop.signal, progress: (share) => share > 0.2 && stop.abort() }).catch((e) => (failure = e.name));
			let small = null;
			listen = (one) => one.kind === "picture" && (small ??= shown(canvas));
			show.resize(320, 180);
			listen = () => {};
			small = await small;
			show.resize(640, 360);
			return { failure, small };
		})(),
	);

/** The card is taken away: the next picture comes from another one. */
report.lose = () =>
	limited(
		(async () => {
			const ask = GPUAdapter.prototype.requestDevice;
			let device = null;
			GPUAdapter.prototype.requestDevice = async function (...args) {
				return (device = await ask.apply(this, args));
			};
			const other = document.createElement("canvas");
			[other.width, other.height] = [320, 180];
			const pictures = [];
			const second = await Show.open({ canvas: other, film: openFilm(await module(), report.text, { files: report.files }), address, told: (one) => one.kind === "picture" && pictures.push(shown(other)) });
			second.at(0.5);
			await whole(second, 0.5);
			// All that were begun are read before the card goes: what is not would fail with it.
			const before = (await Promise.all(pictures)).at(-1);
			pictures.length = 0;
			device.destroy();
			while (!pictures.length) await pause(20);
			await whole(second, 0.5);
			const after = await pictures.at(-1);
			second.close();
			GPUAdapter.prototype.requestDevice = ask;
			return { before, after };
		})(),
	);

/** Stills of another project: the colour at each of `points`, shares of the picture. */
report.colours = ({ text, files, seconds, points }) =>
	limited(
		(async () => {
			const other = openFilm(await module(), text, { files });
			const image = await show.still({ film: other, seconds });
			const ink = new OffscreenCanvas(image.width, image.height).getContext("2d");
			ink.drawImage(image, 0, 0);
			const out = points.map(([u, v]) => [...ink.getImageData(Math.floor(u * image.width), Math.floor(v * image.height), 1, 1).data.subarray(0, 3)]);
			image.close();
			other.close();
			return { out, notes: show.notes };
		})(),
	);

/**
 * A 3D scene with a made-up drawer of spaces: it puts each flat clip where it stands, without any depth. What it is
 * asked and given is what README.md says.
 */
report.space = ({ text, files, times }) =>
	limited(
		(async () => {
			const calls = { made: 0, used: 0, closed: 0, spaces: 0, textures: 0 };
			const space = (given) => {
				calls.made++;
				let device = null;
				let picture = null;
				const kept = new Map();
				return {
					use(next) {
						calls.used++;
						device = next;
						picture = null;
						kept.clear();
					},
					space(frame, layer, scale) {
						calls.spaces++;
						const [width, height] = [frame.width * scale, frame.height * scale];
						const flats = [];
						for (const item of frame.items) {
							const flat = given.flat(item.layer, frame, scale, kept.get(item.layer.clip) ?? null);
							if (!flat) return null;
							kept.set(item.layer.clip, flat);
							flats.push([item.layer, flat]);
						}
						picture ??= device.createTexture({ size: [width, height], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST });
						const encoder = device.createCommandEncoder();
						encoder.beginRenderPass({ colorAttachments: [{ view: picture.createView(), loadOp: "clear", storeOp: "store" }] }).end();
						for (const [{ look }, flat] of flats) encoder.copyTextureToTexture({ texture: flat.texture }, { texture: picture, origin: [Math.round((frame.width / 2 + look.x - flat.width / 2) * scale), Math.round((frame.height / 2 + look.y - flat.height / 2) * scale)] }, [flat.texture.width, flat.texture.height]);
						device.queue.submit([encoder.finish()]);
						return { texture: picture };
					},
					layer: () => null,
					waiting: false,
					settled: async () => {},
					notes: [],
					close() {
						calls.closed++;
						for (const flat of kept.values()) flat.texture.destroy();
						picture?.destroy();
					},
				};
			};
			const other = document.createElement("canvas");
			[other.width, other.height] = [640, 360];
			const made = openFilm(await module(), text, { files });
			let last = null;
			const second = await Show.open({ canvas: other, film: made, address, space, told: (one) => one.kind === "picture" && (last = shown(other)) });
			const stills = [];
			for (const seconds of times) {
				goesOn();
				const image = await second.still({ seconds });
				stills.push(seen(image).n);
				image.close();
			}
			second.at(times[0]);
			await new Promise((done) => setTimeout(done, 500));
			const live = (await last)?.n;
			const { notes } = second;
			second.close();
			made.close();
			return { stills, live, calls, notes };
		})(),
	);

/**
 * Plays a film of large photos with room for `photoBytes` of them, then writes it. Answers for each picture its
 * second, whether its photo was missing and the colours at a quarter and three quarters of its width; the same of
 * the file; how often each photo was read; and the most that was kept. `photos` are the two colours of each.
 */
report.photos = ({ text, files, photos, size, photoBytes, times }) =>
	limited(
		(async () => {
			const links = [];
			for (const [left, right] of photos) {
				const ink = new OffscreenCanvas(...size).getContext("2d");
				ink.fillStyle = left;
				ink.fillRect(0, 0, size[0] / 2, size[1]);
				ink.fillStyle = right;
				ink.fillRect(size[0] / 2, 0, size[0] / 2, size[1]);
				links.push(URL.createObjectURL(await ink.canvas.convertToBlob({ type: "image/jpeg", quality: 0.95 })));
			}
			let reads = {};
			const from = (kind, name) => ((reads[name] = (reads[name] ?? 0) + 1), links[Number(name.slice(6))]);
			const colours = ({ width, height, data }) => [0.25, 0.75].map((u) => [...data.subarray((Math.floor(height / 2) * width + Math.floor(u * width)) * 4).subarray(0, 3)]);
			const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
			const made = openFilm(await module(), text, { files });
			const seen = [];
			let most = 0;
			let ended;
			const end = new Promise((done) => (ended = done));
			let second = null;
			second = await Show.open({
				canvas,
				film: made,
				address: from,
				photoBytes,
				told: ({ kind, seconds }) => {
					if (kind === "ended") ended();
					if (kind !== "picture") return;
					most = Math.max(most, second?.stats.photoBytes ?? 0);
					seen.push([seconds, second?.stats.left.sources ?? 1, pixels(canvas).then(colours)]);
				},
			});
			second.at(0);
			await new Promise((done) => setTimeout(done, 800));
			seen.length = 0;
			await second.play(0);
			await end;
			for (const one of seen) one[2] = await one[2];
			const played = { seen, reads, most };
			reads = {};
			const film = await second.export({ width: 320, height: 180, sound: false });
			await kept("photos.mp4", film.bytes);
			const videos = new Videos({ address, exact: true });
			const written = [];
			for (const seconds of times) {
				goesOn();
				let source = null;
				for (let round = 0; round < 5 && !source; round++) {
					videos.begin();
					source = videos.frame("a", "out/photos.mp4", seconds * TICKS);
					if (!source) await videos.settled(8000);
				}
				const ink = new OffscreenCanvas(320, 180).getContext("2d");
				if (source) ink.drawImage(source.image, 0, 0);
				written.push([seconds, 0, colours(ink.getImageData(0, 0, 320, 180))]);
			}
			videos.close();
			const { notes } = second;
			second.close();
			made.close();
			for (const link of links) URL.revokeObjectURL(link);
			return { played, written, reads, notes };
		})(),
	);

/** How large the text `clip` stands at these seconds, and what the browser says of its line at `font`. */
report.sizes = ({ text, files, clip, times, font, content }) =>
	limited(
		(async () => {
			await document.fonts.load(font);
			const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
			const made = openFilm(await module(), text, { files });
			const second = await Show.open({ canvas, film: made, address });
			const out = times.map((seconds) => (second.at(seconds), second.textSizes([clip, "nobody"])));
			const middle = second.textMiddles([clip, "nobody"]);
			second.close();
			made.close();
			const ink = new OffscreenCanvas(1, 1).getContext("2d");
			ink.font = font;
			const { width, fontBoundingBoxAscent, fontBoundingBoxDescent } = ink.measureText(content);
			return { out, middle, width, tall: fontBoundingBoxAscent + fontBoundingBoxDescent };
		})(),
	);

/** Where points of a colour lie in a picture, as shares of it: `[left, top, right, bottom]`. */
function placeOf({ width, height, data }, isIt) {
	const box = [width, height, 0, 0];
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; x++) {
			const i = (y * width + x) * 4;
			if (!isIt(data[i], data[i + 1], data[i + 2])) continue;
			box[0] = Math.min(box[0], x);
			box[1] = Math.min(box[1], y);
			box[2] = Math.max(box[2], x + 1);
			box[3] = Math.max(box[3], y + 1);
		}
	return [box[0] / width, box[1] / height, box[2] / width, box[3] / height];
}

/**
 * One moment at each quality of the preview: the size of the canvas, where the red box and the green letters stand, how
 * large the text is said to be, and how far the picture is from the full one, made as small. Then a still and an export.
 */
report.quality = ({ text, files, seconds, clip, names }) =>
	limited(
		(async () => {
			const canvas = Object.assign(document.createElement("canvas"), { width: 640, height: 360 });
			const made = openFilm(await module(), text, { files });
			let last = null;
			const second = await Show.open({ canvas, film: made, address, told: (one) => one.kind === "picture" && (last = pixels(canvas)) });
			second.at(seconds);
			await new Promise((done) => setTimeout(done, 800));
			const out = [];
			let whole = null;
			for (const name of names) {
				second.quality = name;
				await new Promise((done) => setTimeout(done, 300));
				const image = await last;
				const { width, height, data } = image;
				if (!whole) {
					whole = new OffscreenCanvas(width, height);
					whole.getContext("2d").putImageData(image, 0, 0);
				}
				const ink = new OffscreenCanvas(width, height).getContext("2d");
				ink.imageSmoothingQuality = "high";
				ink.drawImage(whole, 0, 0, width, height);
				const same = ink.getImageData(0, 0, width, height).data;
				let off = 0;
				for (let i = 0; i < data.length; i++) off += Math.abs(data[i] - same[i]);
				await kept(`quality-${name}.png`, await pngOf(await createImageBitmap(image)));
				out.push({
					name,
					size: [canvas.width, canvas.height],
					red: placeOf(image, (r, g, b) => r > 150 && g < 90 && b < 90),
					green: placeOf(image, (r, g, b) => g > 150 && r < 100 && b < 100),
					sizes: second.textSizes([clip]),
					off: off / (width * height * 3),
				});
			}
			let bad = "";
			try {
				second.quality = "best";
			} catch (e) {
				bad = e.message;
			}
			second.quality = "quarter";
			const still = await second.still({ seconds });
			const film = await second.export({ from: 0, to: 0.2, sound: false });
			await kept("quality.mp4", film.bytes);
			const { size } = await framesOf("out/quality.mp4", [0.05]);
			const canvasSize = [canvas.width, canvas.height];
			second.close();
			made.close();
			return { out, bad, still: [still.width, still.height], export: size, canvas: canvasSize };
		})(),
	);

/** Plays with "automatic" while each picture costs `slow` milliseconds at the full size, and less with fewer pixels. */
report.automatic = ({ text, files, slow }) =>
	limited(
		(async () => {
			const canvas = Object.assign(document.createElement("canvas"), { width: 640, height: 360 });
			const made = openFilm(await module(), text, { files });
			const shares = [];
			let second = null;
			second = await Show.open({
				canvas,
				film: made,
				address,
				quality: "automatic",
				told: ({ kind }) => {
					if (kind !== "picture" || !second?.playing) return;
					if (shares.at(-1) !== second.share) shares.push(second.share);
					const until = performance.now() + slow * (canvas.width / 640) ** 2;
					while (performance.now() < until);
				},
			});
			second.at(0);
			await new Promise((done) => setTimeout(done, 500));
			const before = canvas.width;
			await second.play(0);
			while (second.time < 2.6) await new Promise((done) => setTimeout(done, 20));
			const during = canvas.width;
			second.stop();
			const after = canvas.width;
			second.close();
			made.close();
			return { shares, before, during, after };
		})(),
	);

/** Frames saved as files, and what the browser finds in them. */
report.save = ({ seconds, wishes }) =>
	limited(
		(async () => {
			const out = [];
			for (const wish of wishes) {
				const { bytes, ...said } = await show.save({ seconds, ...wish });
				const image = await createImageBitmap(new Blob([bytes], { type: said.type }));
				const read = seen(image);
				await kept(`saved-${out.length}.${said.type.slice(6)}`, bytes);
				out.push({ ...said, head: [...bytes.subarray(0, 3)], found: [image.width, image.height], n: read.n, green: read.green / (image.width * image.height) });
				image.close();
			}
			const refused = [];
			for (const wrong of [{ type: "tiff" }, { width: 100000 }]) await show.save(wrong).catch((e) => refused.push(e.message));
			return { out, refused };
		})(),
	);

/**
 * Where things of one colour are, as [left, top, right, bottom] in points of the picture, or null: in stills, on the
 * canvas of the preview and in an exported film. The stills are kept as `<name>-<n>.png`.
 */
report.spots = ({ times, colours, name, exported = false }) =>
	limited(
		(async () => {
			const boxes = ({ width, height, data }) =>
				Object.fromEntries(
					Object.entries(colours).map(([key, [r, g, b]]) => {
						// A row or a column with less than three of them is a crumb that the compression of the film left.
						const across = new Uint32Array(width);
						const down = new Uint32Array(height);
						for (let y = 0; y < height; y++)
							for (let x = 0; x < width; x++) {
								const i = (y * width + x) * 4;
								if (Math.abs(data[i] - r) > 60 || Math.abs(data[i + 1] - g) > 60 || Math.abs(data[i + 2] - b) > 60) continue;
								across[x]++;
								down[y]++;
							}
						const many = (n) => n > 2;
						const box = across.some(many) && down.some(many) ? [across.findIndex(many), down.findIndex(many), across.findLastIndex(many) + 1, down.findLastIndex(many) + 1] : null;
						return [key, box];
					}),
				);
			const flat = (image) => {
				const ink = new OffscreenCanvas(image.displayWidth ?? image.width, image.displayHeight ?? image.height).getContext("2d");
				ink.drawImage(image, 0, 0);
				return ink.getImageData(0, 0, ink.canvas.width, ink.canvas.height);
			};
			const out = { stills: [], canvas: [], film: [], notes: [] };
			for (const seconds of times) {
				goesOn();
				const image = await show.still({ seconds });
				await kept(`${name}-${out.stills.length + 1}.png`, await pngOf(image));
				out.stills.push(boxes(flat(image)));
				image.close();
				let last = null;
				listen = (one) => one.kind === "picture" && (last = pixels(canvas));
				show.at(seconds);
				const until = performance.now() + 400;
				while (performance.now() < until) await new Promise((done) => setTimeout(done, 20));
				listen = () => {};
				out.canvas.push(last ? boxes(await last) : null);
			}
			if (exported) {
				const made = await show.export({ sound: false });
				await kept(`${name}.mp4`, made.bytes);
				const videos = new Videos({ address, exact: true });
				for (const seconds of times) {
					goesOn();
					let source = null;
					for (let round = 0; round < 4 && !source; round++) {
						videos.begin();
						source = videos.frame("a", `out/${name}.mp4`, Math.round(seconds * TICKS));
						if (!source) await videos.settled(8000);
					}
					const picture = source && flat(source.image);
					if (picture) await kept(`${name}-film-${out.film.length + 1}.png`, await pngOf(await createImageBitmap(picture)));
					out.film.push(picture ? boxes(picture) : null);
				}
				videos.close();
			}
			out.notes = show.notes;
			return out;
		})(),
	);

report.close = () => {
	show.close();
	film.close();
	return wasm.memory.buffer.byteLength;
};

report.ready = true;
