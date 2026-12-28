// What a message of `model` asks for before it can be done: it answers `{ "needs": [ … ], … }`, `answer` works that out,
// and the message is sent once more with it. Nothing here needs a graphics card or a page.
//
//   import { openFilm } from "../sources/film.js";
//   const reply = send("model.shot", message);
//   if (reply.needs) send("model.shot", { ...message, ...(await answer(reply, { film, bytes })) });

import * as THREE from "three";
import { partNamed } from "./act/named-parts.js";
import { readPlace } from "./act/own-place.js";
import { curveOf } from "./curve.js";
import { Look } from "./look.js";
import { copyOf, pose } from "./model.js";
import { atMoment, sceneOf } from "./scene.js";
import { animationClock, isModel, modelOf } from "./settings.js";
import { boxesIn, clearOf, waysOf } from "./sight.js";
import { fileMatrix, standModel } from "./stand.js";

/** Moments a second at which a part is looked for, and the most of them. */
const RATE = 20;
const MOST = 12000;

/** What can be worked out here so far. */
export const KNOWN = ["points", "rooms", "spots", "boxes", "clear", "ways", "curve", "acted"];

/**
 * The fields to send along with the message once more. `film` is `openFilm(wasm, text, { scene: reply.scene, files })`,
 * the scene the reply names; `bytes(name)` gives the bytes of a file of the project. `motions(video, start, seconds)`
 * measures that part of a video, which takes FFmpeg: `{ text, width, height, fps, name }`, `text` as its filter
 * `vidstabdetect` writes it with `fileformat=ascii`. `message` is what was
 * sent, for people who act: its lines, moves and characters. Fails in plain words.
 */
export async function answer(reply, { film, bytes, motions, message }) {
	const other = reply.needs.find((need) => !KNOWN.includes(need));
	if (other) throw Error(`"${other}" cannot be worked out here yet.`);
	const out = {};
	if (reply.needs.includes("points")) out.points = await pointsOf(reply, { film, bytes });
	if (reply.needs.includes("rooms")) out.rooms = await roomsOf(reply, { film, bytes });
	if (reply.needs.includes("spots")) out.spots = await spotsOf(reply, { film, bytes });
	if (reply.needs.includes("boxes")) out.boxes = await boxesIn(reply, { film, bytes });
	if (reply.needs.includes("clear")) out.clear = await clearOf(reply, { film, bytes });
	if (reply.needs.includes("ways")) out.ways = await waysOf(reply, { film, bytes });
	if (reply.needs.includes("curve")) {
		if (!motions) throw Error("The movement of a video can only be measured where FFmpeg is.");
		const { text, ...video } = await motions(reply.video, reply.start, reply.seconds).catch((error) => {
			// What the system says of a file has a path in it, which nobody asked for.
			throw typeof error?.code === "string" ? Error(`The video "${nameIn(reply.video)}" can't be read. It may have been moved or deleted: find it again first.`) : error;
		});
		out.curve = curveOf(text, { ...video, start: reply.start });
	}
	if (reply.needs.includes("acted")) {
		// A lot of its own, and few messages need it.
		const { actedOf } = await import("./acted.js");
		const look = new Look({ film, bytes });
		try {
			Object.assign(out, await actedOf(reply, { film, look, message }));
		} finally {
			look.free();
		}
	}
	return out;
}

/** The name of a file without its folders. */
const nameIn = (name) => String(name).split(/[\\/]/).at(-1);

/** Parts whose place is wanted for the hand of somebody. */
const HAND = /^(Hand|Forearm|Arm)[RL]$/;

/**
 * `{ "ann.HandR": [[second, x, y, z], …] }`: the middle of each part, in seconds and pixels of the scene, y down and z
 * towards the viewer. Of other parts than hands it is the middle of the box around all of it as it stands in the scene,
 * and after it come how wide that is from whichever side it is wider, and how high.
 */
async function pointsOf({ of, from, until }, { film, bytes }) {
	if (!(until >= from)) throw Error(`"until" (${until} s) is before "from" (${from} s).`);
	const look = new Look({ film, bytes });
	const { unit } = look;
	const out = Object.fromEntries(of.map((name) => [name, []]));
	try {
		for (const second of momentsOf(from, until)) {
			const frame = look.frame(second);
			const { things, moments } = sceneOf(frame, isModel);
			const clips = new Map();
			for (const { layer, places } of things) {
				if (!isModel(layer)) continue;
				const wanted = of.filter((name) => name.startsWith(`${layer.clip}.`));
				if (!wanted.length) continue;
				const { model: file } = await look.file(layer.name);
				const nth = clips.get(file) ?? 0;
				clips.set(file, nth + 1);
				const model = copyOf(file, nth);
				const settings = modelOf(layer.settings.all());
				const holder = standModel(pose(model, settings, animationClock(settings, layer.seconds ?? 0)), atMoment(places, 0, moments), settings, frame, unit);
				holder.updateMatrixWorld(true);
				for (const name of wanted) {
					const own = name.slice(layer.clip.length + 1);
					const part = model.parts.get(own)?.object;
					if (!part) throw Error(`The model of "${layer.clip}" has no part "${own}".`);
					const box = HAND.test(own) ? null : new THREE.Box3().setFromObject(part, true);
					const hasBox = box && !box.isEmpty();
					const { x, y, z } = hasBox ? box.getCenter(new THREE.Vector3()) : middleOf(part, model.parts);
					const size = hasBox ? box.getSize(new THREE.Vector3()) : null;
					out[name].push([second, x / unit, -y / unit, z / unit, ...(size ? [Math.max(size.x, size.z) / unit, size.y / unit] : [])].map((value) => Math.round(value * 1000) / 1000));
				}
				holder.clear();
			}
		}
	} finally {
		look.free();
	}
	const gone = of.find((name) => !out[name].length);
	if (gone) throw Error(`"${gone}" is not there between ${from} and ${until} s of the scene.`);
	return out;
}

/** Each of these clips as a place, at a second of the scene: `use(id, place, matrix, unit)`, `matrix` from its file into the scene. */
async function eachPlace(ids, second, { film, bytes }, use) {
	const look = new Look({ film, bytes });
	const { unit } = look;
	try {
		for (const id of ids) {
			const frame = look.frame(second);
			const { things, moments } = sceneOf(frame, isModel);
			const thing = things.find(({ layer }) => layer.clip === id && isModel(layer));
			if (!thing) throw Error(`"${id}" is not there at ${second} s of the scene.`);
			const { layer, places } = thing;
			const { model, bytes: file } = await look.file(layer.name);
			const settings = modelOf(layer.settings.all());
			const holder = standModel(pose(model, settings, animationClock(settings, layer.seconds ?? 0)), atMoment(places, 0, moments), settings, frame, unit);
			holder.updateMatrixWorld(true);
			const matrix = fileMatrix(model);
			holder.clear();
			use(id, readPlace(file, matrix.getMaxScaleOnAxis()), matrix, unit);
		}
	} finally {
		look.free();
	}
}

/** `{ "hall": { side, back } }`: how far a camera may go in each place, in the units of its file; nothing in the open. */
async function roomsOf({ rooms, from }, given) {
	const out = {};
	await eachPlace(rooms, from, given, (id, { walls }) => (out[id] = { ...walls }));
	return out;
}

/** `{ "hall.Stage": [x, y, z] }`: where one stands at a named part of a model or at an empty of it, in pixels of the scene. */
async function spotsOf({ of, from }, given) {
	const out = {};
	const asked = of.map((name) => [name.slice(0, name.lastIndexOf(".")), name.slice(name.lastIndexOf(".") + 1)]);
	await eachPlace([...new Set(asked.map(([id]) => id))], from, given, (id, { spots }, matrix, unit) => {
		for (const [clip, wanted] of asked) {
			if (clip !== id) continue;
			const name = partNamed(Object.keys(spots), wanted);
			if (!name) throw Error(`"${id}" has no spot "${wanted}". ${Object.keys(spots).length ? `It has: ${Object.keys(spots).slice(0, 24).join(", ")}` : "Its file names none"}.`);
			const { x, y, z } = new THREE.Vector3(spots[name].x, spots[name].y, spots[name].z).applyMatrix4(matrix);
			out[`${id}.${wanted}`] = [x / unit, -y / unit, z / unit].map((value) => Math.round(value * 10) / 10);
		}
	});
	return out;
}

function momentsOf(from, until) {
	const steps = Math.min(MOST, Math.max(0, Math.ceil((until - from) * RATE - 1e-6)));
	return Array.from({ length: steps + 1 }, (_, i) => Math.round(Math.min(until, from + (steps && ((until - from) * i) / steps)) * 1000) / 1000);
}

/** The middle of what belongs to a part itself, without the parts that hang on it; of a bone, where it is. */
function middleOf(part, parts) {
	const others = new Set([...parts.values()].map(({ object }) => object));
	const box = new THREE.Box3();
	const own = new THREE.Box3();
	const visit = (object) => {
		if (object.isMesh && !object.isSkinnedMesh) {
			if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
			own.union(box.copy(object.geometry.boundingBox).applyMatrix4(new THREE.Matrix4().copy(part.matrixWorld).invert().multiply(object.matrixWorld)));
		}
		for (const child of object.children) if (!others.has(child)) visit(child);
	};
	visit(part);
	// In the part's own directions: the middle of a hand is the same one however it is turned.
	const middle = own.isEmpty() ? new THREE.Vector3() : own.getCenter(new THREE.Vector3());
	return middle.applyMatrix4(part.matrixWorld);
}
