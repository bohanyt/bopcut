// The page of the hidden browser that cuts a drawn character (an anime character, a VTuber) out of a video: it runs the
// model on every frame on the graphics card and answers with a matte, a video as long as the one it read, white where the
// character is. character-cutout.ts starts it and joins the matte with the picture.
import { AutoModel, env, Tensor } from "@huggingface/transformers";
import { ALL_FORMATS, BlobSource, BufferTarget, CanvasSource, getFirstEncodableVideoCodec, Input, Mp4OutputFormat, Output, QUALITY_VERY_HIGH, VideoSampleSink, WebMOutputFormat } from "mediabunny";
import { type Area, areaBox, characterView, cleanMask, evenPooling, MASK_SIDE, maskBoxes, overlaidBoxes, type Square, squareAround, steadyMask, wholeView, within } from "./matte-shape";

/** The longest side of the matte: ffmpeg scales it to the picture. */
const MATTE_SIDE = 1920;
/** Frames looked at first, over the whole range, to find where the character is: at least the first number, and one for every LOOK_EVERY seconds up to the second. */
const LOOKS = [6, 12] as const, LOOK_EVERY = 5;
/** Above this many frames a second, every second frame keeps the mask before it. */
const MOST_FPS = 31;

type Report = (body: { stage: string } | { done: number; total: number }) => void;
type Mask = (draw: (context: OffscreenCanvasRenderingContext2D) => void) => Promise<Float32Array>;

/** Reads the model file. */
async function readBytes(url: string): Promise<Uint8Array<ArrayBuffer>> {
	const response = await fetch(url, { cache: "no-store" });
	if (!response.ok) throw new Error(`The model could not be read (HTTP ${response.status}).`);
	return new Uint8Array(await response.arrayBuffer());
}

/** The model, ready on the graphics card. */
async function loadModel(modelUrl: string): Promise<Mask> {
	const { gpu } = navigator as Navigator & { gpu?: { requestAdapter(options: object): Promise<{ info?: { isFallbackAdapter?: boolean } } | null> } };
	const adapter = await gpu?.requestAdapter({ powerPreference: "high-performance" });
	// A fallback adapter draws on the processor, minutes for every second of video.
	if (!adapter || adapter.info?.isFallbackAdapter) throw new Error("This needs a graphics card that Chrome or Edge can use, and the hidden browser found none.");
	// The server has the model file: nothing is asked of the model hub, and nothing is kept in the browser.
	env.allowLocalModels = true;
	env.allowRemoteModels = false;
	env.useBrowserCache = false;
	env.useCustomCache = true;
	env.customCache = {
		async match(url: string) {
			if (!String(url).endsWith(".onnx")) return undefined;
			const bytes = await readBytes(modelUrl);
			evenPooling(bytes);
			return new Response(bytes, { headers: { "Content-Length": String(bytes.length) } });
		},
		async put() {},
	};
	const options = { config: { model_type: "custom" }, model_file_name: "model", subfolder: "", dtype: "fp32", device: "webgpu" };
	const model = await AutoModel.from_pretrained("character", options as unknown as Parameters<typeof AutoModel.from_pretrained>[1]);
	const side = MASK_SIDE, count = side * side;
	const context = new OffscreenCanvas(side, side).getContext("2d", { willReadFrequently: true })!;
	const pixels = new Float32Array(3 * count);
	return async (draw) => {
		context.setTransform(1, 0, 0, 1, 0, 0);
		context.fillStyle = "#000";
		context.fillRect(0, 0, side, side);
		draw(context);
		const { data } = context.getImageData(0, 0, side, side);
		for (let i = 0; i < count; i++) {
			pixels[i] = data[i * 4] / 255;
			pixels[i + count] = data[i * 4 + 1] / 255;
			pixels[i + 2 * count] = data[i * 4 + 2] / 255;
		}
		const result = await model({ img: new Tensor("float32", pixels, [1, 3, side, side]) }) as { mask: Tensor };
		return cleanMask(Float32Array.from(result.mask.data as Float32Array));
	};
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

/** The matte of a video. `still` is a picture held for a moment: one mask is enough for it. `area` is the part of the picture to cut out of; the rest is background. */
export async function characterMatte({ video, modelUrl, still, area, report }: { video: Blob; modelUrl: string; still: boolean; area: Area | null; report: Report }): Promise<Uint8Array> {
	report({ stage: "loading the model" });
	const maskOf = await loadModel(modelUrl);
	const input = new Input({ source: new BlobSource(video), formats: ALL_FORMATS });
	const track = await input.getPrimaryVideoTrack();
	if (!track) throw new Error("No picture to cut out.");
	const width = track.displayWidth, height = track.displayHeight, sink = new VideoSampleSink(track);
	const total = (await track.computePacketStats()).packetCount, end = await track.computeDuration(), first = await track.getFirstTimestamp();
	// One canvas holds each frame, so the model can draw it more than once.
	const frame = new OffscreenCanvas(width, height), onFrame = frame.getContext("2d", { alpha: false })!;

	report({ stage: "looking for the character" });
	const part = area && areaBox(area, width, height), wide = part ? squareAround(part) : wholeView(width, height), looks = [];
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
	type Held = { mask: Float32Array; times: { timestamp: number; duration: number }[] };
	let before: Float32Array | null = null, held: Held | null = null, done = 0, masked = Number.NEGATIVE_INFINITY;
	const across = matte.width / width, down = matte.height / height;
	const write = async ({ mask, times }: Held) => {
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
			if (done % 5 === 0 || done === total) report({ done, total });
		}
	};
	for await (const sample of sink.samples()) {
		const { timestamp, duration } = sample;
		if (still ? !held : timestamp - masked > 1 / MOST_FPS) {
			masked = timestamp;
			sample.draw(onFrame, 0, 0, width, height);
			const mask: Float32Array = await maskOf((context) => drawView(context, frame, view, width, height, true));
			if (held) {
				if (before) steadyMask(before, held.mask, mask);
				await write(held);
				before = held.mask;
			}
			held = { mask, times: [] };
		}
		sample.close();
		held?.times.push({ timestamp, duration });
	}
	if (held) await write(held);
	await output.finalize();
	return new Uint8Array(target.buffer!);
}
