// The worker the cutouts are made in, so that the page goes on meanwhile. Whoever stops it ends the worker.
//
// In:  { id, do: "load", from, reader, own, follow, device } | { id, do: "look" | "cut", address, wish }
//      `own` is where the person's own program is asked, for people: no model is loaded then
//      `wish` is what `cutout.make` says it needs: kind, what, box, at, from, to, look
// Out: { id, told: { stage, share, left } }, then { id, ok: true, got } | { id, ok: false, why, code }
import { Film, Still } from "./film.js";
import { pick, SEEN } from "./follow.js";
import { Characters, Follower } from "./models.js";
import { People } from "./people.js";
import { cut, EveryCharacter, lookAt, OneThing } from "./tasks.js";

/** Reading a film and writing the mask needs threads as well, and a person goes on editing. */
const THREADS = 2;

let media = null;
let characters = null;
let own = null;
let follower = null;
/** The file and the thing of the last message: after the first look the rest goes on with them. */
let now = null;

async function load({ from, reader, own: program, follow, device = "webgpu" }) {
	media = await import(reader);
	own = program;
	if (own) return {};
	const at = (name) => new URL(`library/${name}`, from).href;
	const ort = await import(at("ort.webgpu.min.mjs"));
	ort.env.wasm.wasmPaths = { mjs: at("ort-wasm-simd-threaded.asyncify.mjs"), wasm: at("ort-wasm-simd-threaded.asyncify.wasm") };
	ort.env.wasm.numThreads = self.crossOriginIsolated ? THREADS : 1;
	const file = (model) => (name) => new URL(`${model}/${name}`, from).href;
	characters ??= await Characters.load(ort, file("characters"), device);
	if (follow && !follower) {
		follower = await Follower.load(ort, file("follow"), device);
		// The first look only gets the graphics card ready: from the second one on it is known how long one takes.
		await pick(follower, new Uint8ClampedArray(4 * SEEN * SEEN), { left: 0.4, top: 0.4, width: 0.2, height: 0.2 });
	}
	return {};
}

async function taskOf(address, { kind, what, box, at = 0 }) {
	const key = JSON.stringify([address, what, box, at]);
	if (now?.key === key) return now;
	now?.film.close();
	now = null;
	const film = kind === "image" ? await Still.open(address) : await Film.open(media, address);
	const task = what === "people" ? new People(media, film, own) : what === "box" ? new OneThing(characters, follower, film, { left: box[0], top: box[1], width: box[2], height: box[3] }, at) : new EveryCharacter(characters, film);
	return (now = { key, film, task, isReady: false });
}

/** Tells how far a stage is, at most five times a second, and about how many seconds of it are left. */
function teller(id, stage) {
	const began = performance.now();
	let told = -Infinity;
	return (share) => {
		const time = performance.now();
		if (time - told < 200 && share < 1) return;
		told = time;
		const took = (time - began) / 1000;
		self.postMessage({ id, told: { stage, share: Math.max(0, Math.min(1, share)), ...(share > 0.02 && took > 2 && { left: Math.round((took * (1 - share)) / share) }) } });
	};
}

/** The part of a file that is asked for and is there. */
function partOf(film, { from = 0, to = 0 }) {
	if (film.isStill) return [0, 0];
	const part = [Math.max(from, film.first), Math.min(to, film.end)];
	if (!(part[1] > part[0])) throw Error("There is nothing to cut out: the file has no picture at that time.");
	return part;
}

const does = {
	load,

	/** One picture with only what would stay: a PNG that is seen through elsewhere. */
	async look({ id, address, wish }) {
		const state = await taskOf(address, wish);
		const { film, task } = state;
		const [from, to] = partOf(film, wish);
		const time = film.isStill ? 0 : Math.max(from, Math.min(wish.look ?? from, to - 0.001));
		if (wish.what === "box") await task.find();
		else if (wish.what === "people") await task.glance(time);
		else if (!state.isReady) {
			await task.ready(from, to, teller(id, "find"));
			state.isReady = true;
		}
		const began = performance.now();
		const picture = await lookAt(task, film, wish.what === "box" ? (wish.at ?? 0) : time);
		const took = (performance.now() - began) / 1000;
		return { picture, drawn: wish.what === "box" ? task.drawn : true, took, about: film.isStill ? 0 : Math.round((to - from) * (await task.perSecond(took))), width: film.width, height: film.height };
	},

	/** The mask: `{ file, from, to, width, height }`. */
	async cut({ id, address, wish }) {
		const state = await taskOf(address, wish);
		const { film, task } = state;
		const [from, to] = partOf(film, wish);
		if (!state.isReady) {
			await task.ready(from, to, teller(id, wish.what === "box" ? "follow" : "find"));
			// The matte of a program is read forwards, once.
			state.isReady = wish.what !== "people";
		}
		return cut(media, task, film, from, to, teller(id, "cut"));
	},
};

/** One after the other, in the order they came. */
let line = Promise.resolve();

self.onmessage = ({ data }) => {
	line = line.then(async () => {
		try {
			self.postMessage({ id: data.id, ok: true, got: await does[data.do](data) });
		} catch (error) {
			self.postMessage({ id: data.id, ok: false, why: String(error?.message ?? error), code: error?.code ?? "" });
		}
	});
};
