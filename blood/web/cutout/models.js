// The two models of the cutouts, and what goes in and comes out of their graphs. They run on the graphics card, in the
// worker (worker.js). Everything around them is plain arithmetic: shape.js, edge.js, follow.js.
import { cellsFirst, SEEN } from "./follow.js";

/** Pixels a side of what the model for drawn characters sees and answers. */
export const DRAWN = 1024;

/**
 * Both models make their pictures smaller by halves of even sizes, and still say "round up" (`ceil_mode`), which the
 * graphics card's part of the library does not do. Rounding changes nothing here, so the word is taken out of the bytes of
 * the file. Answers how often it stood there.
 */
export function evenPooling(bytes) {
	const name = [...new TextEncoder().encode("ceil_mode")];
	let found = 0;
	for (let at = bytes.indexOf(name[0]); at >= 0; at = bytes.indexOf(name[0], at + 1)) {
		if (!name.every((letter, i) => bytes[at + i] === letter)) continue;
		const value = at + name.length;
		if (bytes[value] === 0x18 && bytes[value + 1] === 1) {
			bytes[value + 1] = 0;
			found++;
		}
	}
	return found;
}

async function sessionOf(ort, file, device, places = {}) {
	const answer = await fetch(file);
	if (!answer.ok) throw Error(`${file.split("/").at(-1)}: the editor's server answers ${answer.status}`);
	const bytes = new Uint8Array(await answer.arrayBuffer());
	evenPooling(bytes);
	return ort.InferenceSession.create(bytes, { executionProviders: [device], graphOptimizationLevel: "all", logSeverityLevel: 3, ...(device === "webgpu" && { preferredOutputLocation: places }) });
}

/** Knows which pixels of a picture belong to drawn characters. */
export class Characters {
	#ort;
	#session;
	/** One picture at a time: the library refuses a second one meanwhile. */
	#line = Promise.resolve();

	/** `file(name)` is the address of a file of the model. */
	static async load(ort, file, device) {
		const made = new Characters();
		made.#ort = ort;
		made.#session = await sessionOf(ort, file("isnetis.onnx"), device);
		return made;
	}

	/** The mask of a picture of 1024 by 1024, given as red, green, blue and one more byte for each pixel. */
	look(colours) {
		const asked = this.#line.then(() => this.#look(colours));
		this.#line = asked.catch(() => {});
		return asked;
	}

	async #look(colours) {
		const n = DRAWN * DRAWN;
		const values = new Float32Array(3 * n);
		for (let k = 0; k < 3; k++) for (let i = 0, at = k; i < n; i++, at += 4) values[k * n + i] = colours[at] / 255;
		const { mask } = await this.#session.run({ img: new this.#ort.Tensor("float32", values, [1, 3, DRAWN, DRAWN]) });
		const data = new Uint8Array(n);
		for (let i = 0; i < n; i++) data[i] = Math.max(0, Math.min(255, Math.round(mask.data[i] * 255)));
		mask.dispose();
		return { data, width: DRAWN, height: DRAWN };
	}
}

/** The four graphs of the follower, for follow.js. */
export class Follower {
	#ort;
	#graphs;
	/** Where each cell is, for the model: the same for every picture. */
	#cells = null;

	static async load(ort, file, device) {
		const made = new Follower();
		made.#ort = ort;
		// What only goes from one graph into the next stays on the graphics card.
		const [see, decide, recall, remember] = [
			await sessionOf(ort, file("vision_encoder.onnx"), device, { feats0: "gpu-buffer", feats1: "gpu-buffer", feats2: "cpu", pos0: "gpu-buffer", pos1: "gpu-buffer", pos2: "cpu" }),
			await sessionOf(ort, file("mask_decoder.onnx"), device, { pred_masks: "cpu", high_res_masks: "gpu-buffer", iou_scores: "cpu", object_pointer: "cpu", object_score_logits: "cpu" }),
			await sessionOf(ort, file("memory_attention.onnx"), device),
			await sessionOf(ort, file("memory_encoder.onnx"), device),
		];
		made.#graphs = { see, decide, recall, remember };
		return made;
	}

	#floats(values, ...size) {
		return new this.#ort.Tensor("float32", values, size);
	}

	/** What the model sees in a picture (`asSeen`). `close` gives the card its room back. */
	async see(values) {
		const wanted = ["feats0", "feats1", "feats2", ...(this.#cells ? [] : ["pos2"])];
		const { feats0, feats1, feats2, pos2 } = await this.#graphs.see.run({ pixel_values: this.#floats(values, 1, 3, SEEN, SEEN) }, wanted);
		if (pos2) this.#cells = cellsFirst(pos2.data);
		return {
			fine: [feats0, feats1],
			deep: feats2.data,
			close() {
				feats0.dispose();
				feats1.dispose();
			},
		};
	}

	/** Where the thing is: `points` are `[x, y, kind]` in pixels of what the model sees. */
	async decide({ fine: [feats0, feats1] }, deep, points) {
		const out = await this.#graphs.decide.run({
			feats0,
			feats1,
			feats2: this.#floats(deep, 1, 256, 64, 64),
			input_points: this.#floats(Float32Array.from(points.flatMap(([x, y]) => [x, y])), 1, 1, points.length, 2),
			input_labels: new this.#ort.Tensor("int32", Int32Array.from(points, ([, , kind]) => kind), [1, 1, points.length]),
		}, ["pred_masks", "high_res_masks", "object_pointer", "object_score_logits"]);
		return { scores: out.pred_masks.data, large: out.high_res_masks, pointer: Float32Array.from(out.object_pointer.data), sure: out.object_score_logits.data[0] };
	}

	/** What the model sees, together with what it remembers. */
	async recall({ deep }, { rows, places, pointers }) {
		const [looks, thing] = [rows.length / 64, pointers.length / 64];
		const { conditioned_features: told } = await this.#graphs.recall.run({
			current_vision_features: this.#floats(cellsFirst(deep), 4096, 1, 256),
			current_vision_position_embeddings: this.#floats(this.#cells, 4096, 1, 256),
			spatial_memory: this.#floats(rows, looks, 1, 64),
			spatial_memory_position_embeddings: this.#floats(places, looks, 1, 64),
			pointer_memory: this.#floats(pointers, thing, 1, 64),
			pointer_memory_position_embeddings: this.#floats(new Float32Array(pointers.length), thing, 1, 64),
		});
		return told.data;
	}

	/** What to remember of a look. `large` is the shape `decide` answered, and is given back. */
	async remember({ deep }, large, isPicked) {
		try {
			const { memory_tokens: rows, memory_pos_enc: places } = await this.#graphs.remember.run({
				vision_features: this.#floats(deep, 1, 256, 64, 64),
				pred_masks_high_res: large.dims.length === 4 ? large : large.reshape([1, 1, SEEN, SEEN]),
				is_mask_from_pts: new this.#ort.Tensor("bool", [isPicked], [1]),
			});
			return { rows: Float32Array.from(rows.data), places: Float32Array.from(places.data) };
		} finally {
			large.dispose();
		}
	}
}
