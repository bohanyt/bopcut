// The page of the hidden browser that cuts a drawn character (an anime character, a VTuber), or anything that was picked, out of a video: it runs the
// model on every frame on the graphics card and answers with a matte, a video as long as the one it read, white where the
// character is. character-cutout.ts starts it and joins the matte with the picture.
import { Tensor } from "@huggingface/transformers";
import { ALL_FORMATS, BlobSource, BufferTarget, CanvasSource, getFirstEncodableVideoCodec, Input, Mp4OutputFormat, Output, QUALITY_VERY_HIGH, VideoSampleSink, WebMOutputFormat } from "mediabunny";
import { followCharacter } from "./character-follow";
import { type Followed, type FollowFile, followViews, keepFollowed, SHAPE_SIDE, shapeColors, shapeGreys, shapesAt } from "./follow-shape";
import { loadGraph, needGraphicsCard } from "./hidden-model";
import { drawnTimes, hasMost, objectMask } from "./object-edge";
import { type Area, areaBox, characterView, cleanMask, dropSpecks, evenPooling, MASK_SIDE, maskBoxes, overlaidBoxes, type Square, squareAround, steadyMask, wholeView, within } from "./matte-shape";

/** The longest side of the matte: ffmpeg scales it to the picture. */
const MATTE_SIDE = 1920;
/** Frames looked at first, over the whole range, to find where the character is: at least the first number, and one for every LOOK_EVERY seconds up to the second. */
const LOOKS = [6, 12] as const, LOOK_EVERY = 5;
/** Above this many frames a second, every second frame keeps the mask before it. */
const MOST_FPS = 31;
/** A picked thing is a drawn character when the fine model has at least this share of it at each of some moments (`drawnTimes`); anything else is cut along its own colours. */
const LEAST_DRAWN = 0.7;
/** A frame in which the fine model has less than this of a drawn character is cut as anything else is. */
const LEAST_KEPT = 0.2;
/** How far the coarse shape's edge may be off, in its own pixels. */
const COARSE = 1.5;

type Report = (body: { stage: string } | { done: number; total: number }) => void;
type Draw = (context: OffscreenCanvasRenderingContext2D) => void;
type Model = {
	/** Reads what `draw` puts on the model's canvas. While one picture is on the graphics card, the next one can be read. */
	read(draw: Draw): Read;
	/** The model's own mask of what was read; the same mask when the picture has not changed since the last one. One at a time. */
	run(read: Read): Promise<Float32Array>;
	/** A picture's mask, ready to cut with. */
	maskOf(draw: Draw): Promise<Float32Array>;
};
type Read = { pixels: Float32Array; same: boolean };

/** The model, ready on the graphics card. */
async function loadModel(modelUrl: string): Promise<Model> {
	const model = await loadGraph("fine", { url: modelUrl, change: evenPooling });
	const side = MASK_SIDE, count = side * side;
	const context = new OffscreenCanvas(side, side).getContext("2d", { willReadFrequently: true })!;
	// Two, for the one on the graphics card and the one that is read.
	const rooms = [new Float32Array(3 * count), new Float32Array(3 * count)];
	let last: Uint32Array | null = null, mask: Float32Array | null = null;
	const read = (draw: Draw): Read => {
		context.setTransform(1, 0, 0, 1, 0, 0);
		context.fillStyle = "#000";
		context.fillRect(0, 0, side, side);
		draw(context);
		const { data } = context.getImageData(0, 0, side, side), colors = new Uint32Array(data.buffer), before = last;
		last = colors;
		// A recording often shows a picture twice.
		if (before?.every((color, i) => color === colors[i])) return { pixels: rooms[0], same: true };
		const pixels = rooms.reverse()[0];
		for (let i = 0; i < count; i++) {
			pixels[i] = data[i * 4] / 255;
			pixels[i + count] = data[i * 4 + 1] / 255;
			pixels[i + 2 * count] = data[i * 4 + 2] / 255;
		}
		return { pixels, same: false };
	};
	const run = async ({ pixels, same }: Read) => {
		if (same && mask) return mask;
		const result = await model({ img: new Tensor("float32", pixels, [1, 3, side, side]) });
		return mask = Float32Array.from(result.mask.data as Float32Array);
	};
	return { read, run, maskOf: async (draw) => cleanMask((await run(read(draw))).slice()) };
}

/**
 * Draws the `view` of a picture on the model's canvas. Past the picture's edges it goes on mirrored: a character cut
 * off by the frame looks whole to the model, which otherwise thins it out there.
 */
function drawView(context: OffscreenCanvasRenderingContext2D, picture: CanvasImageSource, view: Square, width: number, height: number, mirrored: boolean) {
	const scale = MASK_SIDE / view.side;
	for (const across of mirrored ? [-1, 0, 1] : [0]) {
		for (const down of mirrored ? [-1, 0, 1] : [0]) {
			// Each neighbour is the picture flipped over the edge between them.
			const flipX = across ? -1 : 1, flipY = down ? -1 : 1;
			context.setTransform(scale * flipX, 0, 0, scale * flipY,
				((across > 0 ? 2 : 0) * width - view.x) * scale, ((down > 0 ? 2 : 0) * height - view.y) * scale);
			context.drawImage(picture, 0, 0, width, height);
		}
	}
	context.setTransform(1, 0, 0, 1, 0, 0);
}

/** Draws the part `view` of a followed shape at a mask's size, and keeps of the mask what belongs to it. */
function shapeKeeper(followed: Followed, width: number, height: number) {
	const small = new OffscreenCanvas(SHAPE_SIDE, SHAPE_SIDE), onSmall = small.getContext("2d")!, colors = onSmall.createImageData(SHAPE_SIDE, SHAPE_SIDE);
	const large = new OffscreenCanvas(MASK_SIDE, MASK_SIDE).getContext("2d", { willReadFrequently: true })!;
	large.imageSmoothingQuality = "high";
	return (mask: Float32Array, view: Square, time: number) => {
		shapeColors(shapesAt(followed, time), colors.data);
		onSmall.putImageData(colors, 0, 0);
		large.fillStyle = "#000";
		large.fillRect(0, 0, MASK_SIDE, MASK_SIDE);
		drawView(large, small, view, width, height, false);
		const kept = keepFollowed(mask, large.getImageData(0, 0, MASK_SIDE, MASK_SIDE).data, MASK_SIDE);
		// While the character is out of sight, the edge of another one can be left.
		dropSpecks(mask);
		return kept;
	};
}

/** The mask of a followed thing that is not drawn: its coarse shape, with the edge where the picture's colours change. */
function objectKeeper(followed: Followed, width: number, height: number) {
	const small = new OffscreenCanvas(SHAPE_SIDE, SHAPE_SIDE), onSmall = small.getContext("2d")!, greys = onSmall.createImageData(SHAPE_SIDE, SHAPE_SIDE);
	const large = new OffscreenCanvas(MASK_SIDE, MASK_SIDE).getContext("2d", { willReadFrequently: true })!;
	large.imageSmoothingQuality = "high";
	const shape = new Float32Array(MASK_SIDE * MASK_SIDE);
	return (picture: CanvasImageSource, view: Square, time: number) => {
		shapeGreys(followed, time, greys.data);
		onSmall.putImageData(greys, 0, 0);
		drawView(large, small, view, width, height, true);
		const { data } = large.getImageData(0, 0, MASK_SIDE, MASK_SIDE);
		for (let i = 0; i < shape.length; i++) shape[i] = data[i * 4] / 255;
		drawView(large, picture, view, width, height, true);
		return dropSpecks(objectMask(large.getImageData(0, 0, MASK_SIDE, MASK_SIDE).data, shape, MASK_SIDE, (COARSE * Math.max(width, height) / SHAPE_SIDE) * (MASK_SIDE / view.side)));
	};
}

/**
 * The matte of a video. `still` is a picture held for a moment: one mask is enough for it. `area` is the part of the
 * picture to cut out of; the rest is background. With `at`, a second of the video, `area` is a box around one character or thing at that
 * moment, which is followed from there wherever it goes; `followUrl` has the files for it.
 */
export async function characterMatte({ video, modelUrl, followUrl, still, area, at, report }: {
	video: Blob; modelUrl: string; followUrl: (file: FollowFile) => string; still: boolean; area: Area | null; at: number | null; report: Report;
}): Promise<Uint8Array> {
	await needGraphicsCard();
	report({ stage: "loading the model" });
	const { read, run, maskOf } = await loadModel(modelUrl);
	const input = new Input({ source: new BlobSource(video), formats: ALL_FORMATS });
	const track = await input.getPrimaryVideoTrack();
	if (!track) throw new Error("No picture to cut out.");
	const width = track.displayWidth, height = track.displayHeight, sink = new VideoSampleSink(track);
	const total = (await track.computePacketStats()).packetCount, end = await track.computeDuration(), first = await track.getFirstTimestamp();
	// Canvases hold each frame, so it can be drawn more than once: one frame is on the graphics card while the next is read.
	const frames = Array.from({ length: 2 }, () => new OffscreenCanvas(width, height).getContext("2d", { alpha: false })!), onFrame = frames[0], frame = onFrame.canvas;

	report({ stage: "looking for the character" });
	const picked = area && at !== null ? (still ? first : first + Math.min(Math.max(0, at), Math.max(0, end - first - 0.001))) : null;
	// A look of the model that follows takes about twice as long as a mask.
	let ahead = 0;
	const followed = area && picked !== null
		? await followCharacter({ sink, first, end: still ? first : end, at: picked, box: area, url: followUrl, report: (done, looks) => { ahead = 2 * looks; report({ done: 2 * done, total: ahead + total }); }, check: async (shape) => {
			// Told now, before minutes of work.
			if (!followViews({ from: picked, shapes: [shape] }, width, height)) throw new Error("Nothing to cut out was found in this box. Draw it around one whole character or thing.");
		} })
		: null;
	const views = followed && followViews(followed, width, height), thing = followed && objectKeeper(followed, width, height);
	// The fine model knows drawn characters only, and can take a rock for one in some frames and not in others.
	let isDrawn = true;
	for (const time of picked === null ? [] : drawnTimes(picked, first, still ? first : end)) {
		if (!views || !thing || !isDrawn) break;
		const view = views.at(time), sample = await sink.getSample(time);
		if (!sample) continue;
		sample.draw(onFrame, 0, 0, width, height);
		sample.close();
		isDrawn = hasMost(await maskOf((context) => drawView(context, frame, view, width, height, true)), thing(frame, view, time), LEAST_DRAWN);
	}
	const keep = followed && isDrawn && shapeKeeper(followed, width, height);
	const part = area && !followed ? areaBox(area, width, height) : null;
	let viewAt: (time: number) => Square;
	if (views) {
		viewAt = views.at;
	} else {
		const wide = part ? squareAround(part) : wholeView(width, height), looks = [];
		const times = still ? 1 : Math.min(LOOKS[1], Math.max(LOOKS[0], Math.ceil((end - first) / LOOK_EVERY)));
		for (let look = 0; look < times; look++) {
			const sample = await sink.getSample(first + ((look + 0.5) / times) * (end - first));
			if (!sample) continue;
			sample.draw(onFrame, 0, 0, width, height);
			sample.close();
			looks.push(maskBoxes(await maskOf((context) => drawView(context, frame, wide, width, height, false)), wide));
		}
		// In an area the person chose, everything is meant; otherwise a VTuber over a game goes before the game's own characters.
		const found = part ? looks.flat().map((box) => within(box, part)).filter((box) => box !== null) : overlaidBoxes(looks, width, height);
		const view = characterView(found, width, height);
		if (!view) throw new Error("No drawn character was found in this part. This finds anime characters and VTubers, not real people.");
		viewAt = () => view;
	}

	const shrink = Math.min(1, MATTE_SIDE / Math.max(width, height)), even = (size: number) => Math.max(2, Math.round((size * shrink) / 2) * 2);
	const matte = new OffscreenCanvas(even(width), even(height)), onMatte = matte.getContext("2d", { alpha: false })!;
	const patch = new OffscreenCanvas(MASK_SIDE, MASK_SIDE), onPatch = patch.getContext("2d")!, grey = onPatch.createImageData(MASK_SIDE, MASK_SIDE);
	const codec = await getFirstEncodableVideoCodec(["avc", "vp9", "vp8"], { width: matte.width, height: matte.height });
	if (!codec) throw new Error("The hidden browser cannot write a video.");
	const target = new BufferTarget(), output = new Output({ format: codec === "avc" ? new Mp4OutputFormat() : new WebMOutputFormat(), target });
	const source = new CanvasSource(matte, { codec, bitrate: QUALITY_VERY_HIGH, keyFrameInterval: 1 });
	output.addVideoTrack(source);
	await output.start();

	// A mask is written once the next one is known, which shows what was wrong in it alone (`steadyMask`).
	type Held = { mask: Float32Array; view: Square; times: { timestamp: number; duration: number }[] };
	let before: Float32Array | null = null, held: Held | null = null, done = 0, masked = Number.NEGATIVE_INFINITY;
	const across = matte.width / width, down = matte.height / height;
	const write = async ({ mask, view, times }: Held) => {
		for (let i = 0; i < mask.length; i++) {
			grey.data[i * 4] = grey.data[i * 4 + 1] = grey.data[i * 4 + 2] = Math.round(mask[i] * 255);
			grey.data[i * 4 + 3] = 255;
		}
		onPatch.putImageData(grey, 0, 0);
		onMatte.fillStyle = "#000";
		onMatte.fillRect(0, 0, matte.width, matte.height);
		onMatte.save();
		if (part) {
			onMatte.beginPath();
			onMatte.rect(part.left * across, part.top * down, (part.right - part.left) * across, (part.bottom - part.top) * down);
			onMatte.clip();
		}
		onMatte.drawImage(patch, view.x * across, view.y * down, view.side * across, view.side * down);
		onMatte.restore();
		for (const { timestamp, duration } of times) {
			await source.add(timestamp, duration);
			done++;
			if (done % 5 === 0 || done === total) report({ done: ahead + done, total: ahead + total });
		}
	};
	/** A frame whose mask is being made: `made` is the model's own, null when the thing's colours make it. */
	type Next = { picture: OffscreenCanvas; timestamp: number; view: Square; times: Held["times"]; made: Promise<Float32Array> | null };
	const finish = async ({ picture, timestamp, view, times }: Next, made: Float32Array | null) => {
		const fine = made && cleanMask(made.slice());
		const mask: Float32Array = !fine || (thing && keep && keep(fine, view, timestamp) < LEAST_KEPT) ? thing!(picture, view, timestamp) : fine;
		if (held) {
			// Masks of a square that moves do not line up.
			if (before && !views?.moves) steadyMask(before, held.mask, mask);
			await write(held);
			before = held.mask;
		}
		held = { mask, view, times };
	};
	let next: Next | null = null;
	for await (const sample of sink.samples()) {
		const { timestamp, duration } = sample;
		if (still ? !next : timestamp - masked > 1 / MOST_FPS) {
			masked = timestamp;
			const onPicture = frames.reverse()[0], picture = onPicture.canvas, view = viewAt(timestamp);
			sample.draw(onPicture, 0, 0, width, height);
			const colors = thing && !keep ? null : read((context) => drawView(context, picture, view, width, height, true));
			// The graphics card goes on with this frame while the mask of the one before is finished here.
			const past: Next | null = next, made: Float32Array | null = past && await past.made;
			next = { picture, timestamp, view, times: [], made: colors && run(colors) };
			next.made?.catch(() => {});
			if (colors) await new Promise((resolve) => setTimeout(resolve));
			if (past) await finish(past, made);
		}
		sample.close();
		next?.times.push({ timestamp, duration });
	}
	if (next) await finish(next, await next.made);
	if (held) await write(held);
	await output.finalize();
	return new Uint8Array(target.buffer!);
}
