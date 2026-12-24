// Follows one character that the person put a box around through a video, in the hidden browser: EdgeTAM (facebook/EdgeTAM,
// Apache-2.0) looks FOLLOW_RATE times a second and remembers what it saw. Its shapes are coarse: character-matte.ts takes
// the fine edge from the model for drawn characters and keeps what lies in them.
import { Tensor } from "@huggingface/transformers";
import type { VideoSampleSink } from "mediabunny";
import { followTables } from "./follow-constants";
import { boxPoints, type Followed, type FollowFile, FOLLOW_RATE, followTimes, type Memory, packShape, POINTERS_KEPT, recalled, SHAPE_SIDE } from "./follow-shape";
import { loadGraph } from "./hidden-model";
import type { Area } from "./matte-shape";

const SIDE = 1024, CELLS = 64 * 64, DEEP = 256;
/** What the model's picture is measured against, for red, green and blue. */
const MEAN = [0.485, 0.456, 0.406], SPREAD = [0.229, 0.224, 0.225];
/** Backwards, this many frames are read at once: a video can only be read forwards. */
const HELD = 12;

const floats = (values: Float32Array, size: number[]) => new Tensor("float32", values, size);
const numbersOf = (tensor: Tensor) => tensor.data as Float32Array;
/** Rows and columns swapped, as the memory wants them. */
function turned(values: Float32Array, rows: number, columns: number): Float32Array {
	const result = new Float32Array(values.length);
	for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) result[column * rows + row] = values[row * columns + column];
	return result;
}

type Look = { shape: Int8Array; memory: Memory };

async function loadFollower(url: (file: FollowFile) => string) {
	// The decoder's result is wrong on the graphics card; on the processor it is right, and still quick.
	const graph = (file: FollowFile) => loadGraph(file, { url: url(file) }, file === "mask_decoder" ? "wasm" : "webgpu");
	const see = await graph("vision_encoder"), recall = await graph("memory_attention"), keep = await graph("memory_encoder"), draw = await graph("mask_decoder");
	const { time, none } = followTables(), pixels = new Float32Array(3 * SIDE * SIDE);
	/** One look at a picture: the first with the person's box, the others with what is remembered. */
	const look = async (picture: OffscreenCanvasRenderingContext2D, box: Area | null, picked?: Memory, later: readonly Memory[] = []): Promise<Look> => {
		const { data } = picture.getImageData(0, 0, SIDE, SIDE), count = SIDE * SIDE;
		for (let color = 0; color < 3; color++) for (let i = 0; i < count; i++) pixels[color * count + i] = (data[i * 4 + color] / 255 - MEAN[color]) / SPREAD[color];
		const seen = await see({ pixel_values: floats(pixels, [1, 3, SIDE, SIDE]) }), features = numbersOf(seen.feats2);
		let known: Float32Array;
		if (box || !picked) {
			known = Float32Array.from(features, (value, i) => value + none[Math.floor(i / CELLS)]);
		} else {
			const { tokens, places, pointers, tokenCount, pointerCount } = recalled(picked, later, time);
			const { conditioned_features } = await recall({
				current_vision_features: floats(turned(features, DEEP, CELLS), [CELLS, 1, DEEP]), current_vision_position_embeddings: floats(turned(numbersOf(seen.pos2), DEEP, CELLS), [CELLS, 1, DEEP]),
				spatial_memory: floats(tokens, [tokenCount, 1, 64]), spatial_memory_position_embeddings: floats(places, [tokenCount, 1, 64]),
				pointer_memory: floats(pointers, [pointerCount, 1, 64]), pointer_memory_position_embeddings: floats(new Float32Array(pointers.length), [pointerCount, 1, 64]),
			});
			known = turned(numbersOf(conditioned_features), CELLS, DEEP);
		}
		// Labels 2 and 3 are a box's corners; -1 is no point at all.
		const drawn = await draw({
			feats0: seen.feats0, feats1: seen.feats1, feats2: floats(known, [1, DEEP, 64, 64]),
			input_points: floats(box ? boxPoints(box, SIDE) : new Float32Array(2), [1, 1, box ? 2 : 1, 2]), input_labels: new Tensor("int32", Int32Array.from(box ? [2, 3] : [-1]), [1, 1, box ? 2 : 1]),
		});
		const kept = await keep({ vision_features: seen.feats2, pred_masks_high_res: floats(numbersOf(drawn.high_res_masks), [1, 1, SIDE, SIDE]), is_mask_from_pts: new Tensor("bool", Uint8Array.from([box ? 1 : 0]), [1]) });
		return {
			shape: packShape(numbersOf(drawn.pred_masks).subarray(0, SHAPE_SIDE * SHAPE_SIDE)),
			memory: { tokens: numbersOf(kept.memory_tokens), places: numbersOf(kept.memory_pos_enc), pointer: numbersOf(drawn.object_pointer) },
		};
	};
	return { look, free: () => Promise.all([see, recall, keep, draw].map((model) => model.dispose())) };
}

const canvas = () => {
	const context = new OffscreenCanvas(SIDE, SIDE).getContext("2d", { alpha: false, willReadFrequently: true })!;
	context.imageSmoothingQuality = "high";
	return context;
};

/** The shapes, from `first` to `end`, of the character that `box` is around at the second `at`. */
export async function followCharacter({ sink, first, end, at, box, url, report, check }: {
	sink: VideoSampleSink; first: number; end: number; at: number; box: Area; url: (file: FollowFile) => string; report: (done: number, looks: number) => void;
	/** Throws when what the box is around cannot be cut out. */
	check: (shape: Int8Array) => Promise<void>;
}): Promise<Followed> {
	const { on, back } = followTimes(at, first, end), looks = 1 + on.length + back.length;
	let done = 0;
	const said = () => report(++done, looks);
	const { look, free } = await loadFollower(url);
	try {
		const frame = canvas(), sample = await sink.getSample(at);
		if (!sample) throw new Error("The picture with the box could not be read.");
		sample.draw(frame, 0, 0, SIDE, SIDE);
		sample.close();
		const picked = await look(frame, box);
		await check(picked.shape);
		said();
		const goOn = async (picture: OffscreenCanvasRenderingContext2D, later: Memory[]) => {
			const { shape, memory } = await look(picture, null, picked.memory, later);
			later.push(memory);
			if (later.length > POINTERS_KEPT) later.shift();
			said();
			return shape;
		};
		const after: Int8Array[] = [], before: Int8Array[] = [];
		const ahead: Memory[] = [];
		for await (const next of sink.samplesAtTimestamps(on)) {
			next?.draw(frame, 0, 0, SIDE, SIDE);
			next?.close();
			after.push(await goOn(frame, ahead));
		}
		const held = back.length ? Array.from({ length: Math.min(HELD, back.length) }, canvas) : [], behind: Memory[] = [];
		for (let from = 0; from < back.length; from += HELD) {
			const times = back.slice(from, from + HELD).reverse();
			let read = 0;
			for await (const next of sink.samplesAtTimestamps(times)) {
				next?.draw(held[read], 0, 0, SIDE, SIDE);
				next?.close();
				read++;
			}
			while (read > 0) before.push(await goOn(held[--read], behind));
		}
		return { from: at - before.length / FOLLOW_RATE, shapes: [...before.reverse(), picked.shape, ...after] };
	} finally {
		await free();
	}
}
