// What stands in the open 3D scene at a moment, for the handles over the preview (scene-hands.js): where each clip is,
// the box around it in the picture, and which one a line meets. No page and no graphics card. Places as in hands/view.js.

import * as THREE from "three";
import { axesOf, along, turned } from "./hands/view.js";
import { Look } from "./look.js";
import { copyOf, pose } from "./model.js";
import { cameraOf, fittedScale, groundOf, lightOf, placeOf, REST_CAMERA } from "./scene.js";
import { animationClock, isModel, modelOf } from "./settings.js";
import { standModel } from "./stand.js";

const DEGREES = Math.PI / 180;
/** How far beside a line or a point of a model still counts as on it, in pixels of the canvas. */
const SLIP = 8;
/** A model whose file is not read yet: what one that is fitted to the canvas fits in. */
const UNREAD = { corners: [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => [x, y, z]))), origin: [0, 0, 0], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] };
/** A text of `fontSize` 1 is this share of the height of the canvas (docs/agent/captions.md). */
const TEXT_SIZES = 90;
const TOOLS = { camera3d: "camera", light3d: "light", ground3d: "ground" };

export class Things {
	#look;
	#models = new Map();
	#changed;

	/** `film` and `bytes(name)` as for `Look`. `changed()` is called when a file was read: boxes that were a guess are known then. */
	constructor({ film, bytes, changed }) {
		this.#look = new Look({ film, bytes });
		this.#changed = changed;
		this.film = film;
	}

	/**
	 * The scene at a second: `{ sight, camera, things, texts, hits }`, from the lowest clip up, or null when it is no 3D scene.
	 * `camera` is that of the film; the sight has `view` in its place where somebody looks around. `size(name)` says how
	 * large a file is, `texts(clips)` how large texts are, as `player.textSizes`. The `texts` of the answer are all that are
	 * there: one whose size nobody knows yet is not among the things.
	 */
	at(second, { size, texts, view = null }) {
		const frame = this.#look.frame(second);
		if (!frame.isSpace) return null;
		const canvas = { width: frame.width, height: frame.height };
		const { unit } = this.#look;
		const layers = [];
		for (const { layer, from, to } of frame.items) for (const one of [layer, from, to]) if (one) layers.push(one);
		// The highest camera is the one that films.
		const filming = layers.findLast(({ source, name }) => source === "graphic" && name === "camera3d");
		const camera = filming ? cameraOf(filming, filming.look, unit) : REST_CAMERA;
		const sight = { camera: view ?? camera, canvas };
		const all = layers.flatMap(({ source, clip }) => (source === "text" ? [clip] : []));
		const written = texts(all);
		const stands = new Map();
		const things = layers.flatMap((layer) => {
			const tool = layer.source === "graphic" ? TOOLS[layer.name] : null;
			if (tool) return [toolOf(tool, layer, unit)];
			if (isModel(layer)) return [this.#model(layer, canvas, unit, stands)];
			const card = cardOf(layer, sight, { size, written });
			return card ? [card] : [];
		});
		return { sight, camera, things, texts: all, hits: (thing, ray) => this.#hits(stands.get(thing.clip), ray, canvas, unit) };
	}

	free() {
		this.#look.free();
		this.#models.clear();
	}

	/** The model of a file, or null while it is read; also when it can't be. */
	#file(name) {
		if (!this.#models.has(name)) {
			this.#models.set(name, null);
			this.#look.file(name).then(
				({ model }) => {
					this.#models.set(name, model);
					this.#changed();
				},
				(error) => console.info(`The box of a 3D model stays a guess: ${error.message}`),
			);
		}
		return this.#models.get(name);
	}

	#model(layer, canvas, unit, stands) {
		const settings = modelOf(layer.settings.all());
		const clock = animationClock(settings, layer.seconds ?? 0);
		const model = this.#file(layer.name);
		const place = placeOf(layer.look, false);
		const { scaleX, scaleY } = place;
		const at = [place.x, place.y, place.z];
		const axes = axesAt(place);
		const isFile = settings.placement === "file";
		const share = (isFile ? 1 : fittedScale(canvas)) / unit;
		const deep = Math.sqrt(Math.abs(scaleX * scaleY));
		const there = ([x, y, z]) => on({ at, axes }, x * scaleX * share, -y * scaleY * share, z * deep * share);
		const box = (model && boxOf(model, settings, clock)) || UNREAD;
		stands.set(layer.clip, model && { model, settings, clock, place });
		const degrees = settings.rotation.map((angle) => angle / DEGREES);
		return {
			clip: layer.clip,
			kind: "model",
			at,
			pivot: there(box.origin),
			axes,
			place,
			// Its clip's own size grows it about the clip's place, which may be far from it.
			sizes: isFile ? [{ where: "set", key: "modelScale", value: settings.scale }] : sizesOf(place),
			turns: modelTurns(settings.rotation, box.axes, place).map((axis, i) => ({ where: "set", key: ["rotationX", "rotationY", "rotationZ"][i], name: "xyz"[i], value: degrees[i], axis })),
			corners: box.corners.map(there),
		};
	}

	/** How far along a line it first meets a model, in pixels of the canvas; null when it goes past it. */
	#hits(standing, { from, toward }, canvas, unit) {
		if (!standing) return null;
		const { model, settings, clock, place } = standing;
		const posed = pose(copyOf(model, 0), settings, clock);
		const holder = standModel(posed, place, settings, canvas, unit);
		holder.updateMatrixWorld(true);
		const ray = new THREE.Raycaster(new THREE.Vector3(from[0] * unit, -from[1] * unit, from[2] * unit), new THREE.Vector3(toward[0], -toward[1], toward[2]));
		// Lines and points are as thick as a finger's slip: three.js takes that in the units of the file.
		ray.params.Line.threshold = ray.params.Points.threshold = (SLIP * unit) / (model.node.object.matrixWorld.getMaxScaleOnAxis() || 1);
		// What a rigged mesh takes up is kept from an earlier pose.
		posed.traverse((part) => {
			if (!part.isSkinnedMesh) return;
			part.computeBoundingSphere();
			part.computeBoundingBox();
		});
		const hit = ray.intersectObject(holder, true).find(({ object }) => isShown(object));
		holder.remove(posed);
		return hit ? hit.distance / unit : null;
	}
}

const isShown = (object) => {
	for (let each = object; each; each = each.parent) if (!each.visible) return false;
	return true;
};

/** The place `x` to the right of a thing, `y` down and `z` toward its front, in its own directions. */
const on = ({ at, axes }, x, y, z = 0) => along(along(along(at, axes.right, x), axes.down, y), axes.toward, z);
const axesAt = (place) => ({ right: turned([1, 0, 0], place), down: turned([0, 1, 0], place), toward: turned([0, 0, 1], place) });
const sizesOf = ({ scaleX, scaleY }) => [{ where: "to", key: "scaleX", value: scaleX }, { where: "to", key: "scaleY", value: scaleY }];

/** Something without a picture. The place of a camera is what it looks at, and of the ground only its height counts. */
function toolOf(kind, layer, unit) {
	const place = placeOf(layer.look, false);
	const at = [place.x, place.y, place.z];
	const own = kind === "camera" ? { camera: cameraOf(layer, layer.look, unit) } : kind === "light" ? { light: lightOf(layer) } : { ground: groundOf(layer) };
	return { clip: layer.clip, kind, at, pivot: at, axes: axesAt({ ...place, turnX: 0, turnY: 0 }), place, sizes: [], turns: [], corners: [], ...own };
}

/** A flat clip, or a text in 3D; null while nobody knows how large it is. */
function cardOf(layer, { camera, canvas }, { size, written }) {
	const place = placeOf(layer.look, layer.settings.get("transform.faceCamera", false) === true);
	const { scaleX, scaleY, turn, turnX, turnY } = place;
	const [text, file] = [written[layer.clip], size(layer.name)];
	if (layer.source === "text" && !text) return null;
	const [wide, high, x, y] = text ?? [layer.width ?? file?.width ?? canvas.width, layer.height ?? file?.height ?? canvas.height, 0, 0];
	const at = [place.x, place.y, place.z];
	const axes = place.facesCamera ? facing(camera, turn) : axesAt(place);
	const [left, right] = [(x - wide / 2) * scaleX, (x + wide / 2) * scaleX];
	const [top, bottom] = [(y - high / 2) * scaleY, (y + high / 2) * scaleY];
	const around = [[left, top], [right, top], [right, bottom], [left, bottom]];
	const isSolid = layer.source === "text" && layer.settings.get("text3d.enabled", false) === true;
	const own = { where: "to", key: "turn", name: "z", value: turn, axis: axes.toward };
	return {
		clip: layer.clip,
		kind: "card",
		isText: layer.source === "text",
		at,
		pivot: at,
		axes,
		place,
		sizes: sizesOf(place),
		turns: place.facesCamera
			? [own]
			: [
					{ where: "to", key: "turnX", name: "x", value: turnX, axis: turned([1, 0, 0], { turnY }) },
					{ where: "to", key: "turnY", name: "y", value: turnY, axis: [0, 1, 0] },
					own,
				],
		corners: isSolid ? solidCorners(layer, around, place, canvas.height).map((corner) => on({ at, axes }, ...corner)) : around.map(([a, b]) => on({ at, axes }, a, b)),
	};
}

/** The directions of a flat clip that faces the camera, with its own turn. */
function facing(camera, turn) {
	const { right, down, toward } = axesOf(camera);
	const [sin, cos] = [Math.sin(turn * DEGREES), Math.cos(turn * DEGREES)];
	return { right: right.map((value, i) => value * cos + down[i] * sin), down: down.map((value, i) => value * cos - right[i] * sin), toward };
}

/** Around letters in 3D, which their own settings turn and size where the text stands. */
function solidCorners(layer, around, { scaleX, scaleY }, height) {
	const { rotation, scale } = modelOf(layer.settings.all());
	const turn = new THREE.Euler(...rotation);
	const deep = Math.sqrt(Math.abs(scaleX * scaleY));
	const half = (layer.settings.number("text3d.depth", 25) / 200) * layer.settings.number("fontSize", 15) * (height / TEXT_SIZES);
	const place = new THREE.Vector3();
	return [half, -half].flatMap((z) =>
		around.map(([x, y]) => {
			place.set(x / (scaleX || 1), -y / (scaleY || 1), z).applyEuler(turn);
			return [place.x * scale * scaleX, -place.y * scale * scaleY, place.z * scale * deep];
		}),
	);
}

/**
 * Where a model is around the place of its clip, in units and y up: the corners of its box at rest as its settings turn
 * and size it, the place they do so about, and the directions of its x, y and z before that. Null for an empty one.
 */
function boxOf(model, settings, clock) {
	const { min, max } = model.rest.box;
	if (model.rest.box.isEmpty()) return null;
	const { object } = model.node;
	const posed = pose(copyOf(model, 0), settings, clock);
	posed.removeFromParent();
	object.updateWorldMatrix(true, false);
	const place = new THREE.Vector3();
	const isFile = settings.placement === "file";
	const before = new THREE.Quaternion();
	if (isFile) object.getWorldQuaternion(before).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(...settings.rotation)).invert());
	return {
		corners: [min.x, max.x].flatMap((x) => [min.y, max.y].flatMap((y) => [min.z, max.z].map((z) => place.set(x, y, z).applyMatrix4(object.matrixWorld).toArray()))),
		origin: isFile ? place.setFromMatrixPosition(object.matrixWorld).toArray() : [0, 0, 0],
		axes: [0, 1, 2].map((i) => place.set(0, 0, 0).setComponent(i, 1).applyQuaternion(before).toArray()),
	};
}

/** The axis that each of a model's own three turns goes about as it stands: a drag of one changes one number. */
export function modelTurns([x, y], before, place) {
	// It turns in the directions of its file, y up and x last; a mirrored one the other way round.
	const mirror = [Math.sign(place.scaleX) || 1, Math.sign(place.scaleY) || 1, 1];
	const way = mirror[0] * mirror[1];
	const [sx, cx, sy, cy] = [Math.sin(x), Math.cos(x), Math.sin(y), Math.cos(y)];
	return [[1, 0, 0], [0, cx, sx], [sy, -sx * cy, cx * cy]].map((own) => {
		const [right, up, toward] = own.reduce((sum, value, i) => along(sum, before[i], value), [0, 0, 0]);
		return turned([-right, up, -toward].map((value, i) => value * mirror[i] * way), place);
	});
}
