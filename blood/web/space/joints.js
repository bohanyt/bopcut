// Where the parts of a 3D model are in the picture, and how a drag there turns one (posing.js). No page and no graphics
// card. Places in the picture are pixels of the film from its middle, y down.

import * as THREE from "three";
import { cameraOf } from "./camera.js";
import { Look } from "./look.js";
import { pose } from "./model.js";
import { atMoment, sceneOf, unitsPerPixel } from "./scene.js";
import { animationClock, isModel, modelOf, sizeOf } from "./settings.js";
import { standModel } from "./stand.js";

/** What a limb goes to. Another part goes from where it turns to the middle of what belongs to it, and a little on. */
const NEXT = { Body: "Chest", Chest: "Head", ArmR: "ForearmR", ArmL: "ForearmL", ForearmR: "HandR", ForearmL: "HandL", LegR: "ShinR", LegL: "ShinL" };
const PAST_MIDDLE = 1.7;
/** Of a large mesh so many corners are looked at. */
const MOST = 20000;
const DEGREES = Math.PI / 180;

const changeOf = (rotation) => new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation));

export class Joints {
	#look;
	/** Where the parts of a file end, by its name and the names of the parts. */
	#tips = new Map();

	/** `film` and `bytes(name)` as for `Look`. */
	constructor(given) {
		this.#look = new Look(given);
		this.film = given.film;
	}

	/**
	 * The parts `names` of a clip at a second of the scene: a map from the name to `{ from, to, turned(how) }`, or null
	 * when the clip is no model that is seen then. `from` is what the part turns around. `turned({ around, right, up })`
	 * answers its three turns in degrees after it went so far, in degrees too: `around` like the hand of a clock, `right`
	 * and `up` as a ball that is rolled that way.
	 */
	async of(clip, second, names) {
		const first = this.#layer(clip, second);
		if (!first) return null;
		const { model } = await this.#look.file(first.layer.name);
		// The one before was written over meanwhile.
		const found = this.#layer(clip, second);
		if (!found) return null;
		const { layer, thing, space, frame } = found;
		const settings = modelOf(layer.settings.all());
		const tips = this.#tipsOf(layer.name, model, names);
		const posed = pose(model, settings, animationClock(settings, layer.seconds ?? 0));
		const { camera, seen, isMirrored } = space ? this.#inSpace(thing, space, frame) : this.#alone(layer, settings, frame);
		const holder = space ? standModel(posed, atMiddle(thing.places, space.moments), settings, frame, unitsPerPixel(frame.height)) : new THREE.Group().add(posed);
		holder.updateMatrixWorld(true);
		const parts = new Map(settings.parts);
		const out = new Map();
		for (const name of names) {
			const object = model.parts.get(name)?.object;
			if (!object) continue;
			const pivot = new THREE.Vector3().setFromMatrixPosition(object.matrixWorld);
			const next = model.parts.get(NEXT[name])?.object;
			const end = next ? new THREE.Vector3().setFromMatrixPosition(next.matrixWorld) : tips.get(name).clone().applyMatrix4(object.matrixWorld);
			const [from, to] = [seen(pivot), seen(end)];
			if (!from || !to) continue;
			const turn = turning(object, parts.get(name)?.rotation ?? [0, 0, 0], camera, pivot, isMirrored);
			out.set(name, { from, to, turned: turn });
		}
		holder.clear();
		return out;
	}

	#layer(clip, second) {
		this.film.again?.();
		const frame = this.#look.frame(second);
		this.film.again?.();
		if (frame.isSpace) {
			const space = sceneOf(frame, isModel);
			const thing = space.things.find(({ layer }) => layer.clip === clip && isModel(layer));
			return thing && { layer: thing.layer, thing, space, frame };
		}
		for (const { layer, from, to } of frame.items) for (const one of [layer, from, to]) if (one?.clip === clip && isModel(one)) return { layer: one, frame };
		return null;
	}

	/** The picture of a model alone: it has a camera of its own, and is placed like a flat clip. */
	#alone({ look }, settings, frame) {
		const [width, height] = sizeOf(settings.placement, frame);
		const camera = cameraOf(settings.camera, width / height);
		const [cos, sin] = [Math.cos(look.turn * DEGREES), Math.sin(look.turn * DEGREES)];
		const seen = (place) => {
			const flat = onPicture(place, camera, width, height);
			if (!flat) return null;
			const [x, y] = [flat[0] * look.scaleX, flat[1] * look.scaleY];
			return [look.x + x * cos - y * sin, look.y + x * sin + y * cos];
		};
		return { camera, seen, isMirrored: look.scaleX * look.scaleY < 0 };
	}

	#inSpace(thing, { cameras, moments }, { width, height }) {
		const unit = unitsPerPixel(height);
		const own = atMiddle(cameras, moments);
		const { target } = own;
		const camera = cameraOf({ ...own, target: [target.x * unit, -target.y * unit, target.z * unit] }, width / height);
		return { camera, seen: (place) => onPicture(place, camera, width, height), isMirrored: false };
	}

	/** Where each part ends, in its own directions, from the model as its file has it. */
	#tipsOf(file, model, names) {
		const key = `${file} ${names.join()}`;
		if (!this.#tips.has(key)) {
			pose(model, modelOf({ modelPlacement: "file", modelAnimation: "still" }), 0);
			model.root.updateMatrixWorld(true);
			this.#tips.set(key, endsOf(model, names));
		}
		return this.#tips.get(key);
	}

	free() {
		this.#look.free();
	}
}

const atMiddle = (all, moments) => atMoment(all, Math.floor(moments / 2), moments);

/** Where the camera sees a place, or null behind it. */
function onPicture(place, camera, width, height) {
	if (place.clone().applyMatrix4(camera.matrixWorldInverse).z > -camera.near) return null;
	const { x, y } = place.clone().project(camera);
	return [(x * width) / 2, (-y * height) / 2];
}

function endsOf(model, names) {
	const owners = new Map(names.flatMap((name) => (model.parts.has(name) ? [[model.parts.get(name).object, name]] : [])));
	const boxes = new Map(names.map((name) => [name, new THREE.Box3()]));
	const back = new Map([...owners.keys()].map((object) => [object, object.matrixWorld.clone().invert()]));
	/** The part something hangs on. */
	const known = new Map();
	const ownerOf = (object) => {
		if (!object) return null;
		if (!known.has(object)) known.set(object, owners.has(object) ? object : ownerOf(object.parent));
		return known.get(object);
	};
	const place = new THREE.Vector3();
	model.root.traverse((mesh) => {
		const at = mesh.isMesh && mesh.geometry.attributes.position;
		if (!at) return;
		const { skinIndex, skinWeight } = mesh.geometry.attributes;
		const isRigged = mesh.isSkinnedMesh && skinIndex && skinWeight;
		const step = Math.max(1, Math.ceil(at.count / MOST));
		for (let i = 0; i < at.count; i += step) {
			let on = mesh;
			if (isRigged) {
				let most = 0;
				for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, most)) most = k;
				on = mesh.skeleton.bones[skinIndex.getComponent(i, most)];
			}
			const owner = ownerOf(on);
			if (!owner) continue;
			mesh.getVertexPosition(i, place).applyMatrix4(mesh.matrixWorld).applyMatrix4(back.get(owner));
			boxes.get(owners.get(owner)).expandByPoint(place);
		}
	});
	return new Map([...boxes].map(([name, box]) => [name, box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3()).multiplyScalar(PAST_MIDDLE)]));
}

/** What a part's turns are after it was turned about where it hangs, as the camera sees it. */
function turning(object, rotation, camera, pivot, isMirrored) {
	const change = changeOf(rotation);
	// As the file and its animation have it.
	const base = object.quaternion.clone().multiply(change.clone().invert());
	const holds = object.parent.matrixWorld.clone().setPosition(0, 0, 0);
	const toward = camera.position.clone().sub(pivot).normalize();
	const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
	const above = new THREE.Vector3().crossVectors(toward, right).normalize();
	right.crossVectors(above, toward);
	const was = rotation.map((angle) => angle / DEGREES);
	const about = (axis, degrees) => new THREE.Quaternion().setFromAxisAngle(axis, degrees * DEGREES);
	return ({ around = 0, right: aside = 0, up = 0 }) => {
		const sense = isMirrored ? -1 : 1;
		const whole = about(toward, -around * sense).multiply(about(above, aside * sense)).multiply(about(right, -up));
		const within = new THREE.Quaternion();
		holds.clone().invert().multiply(new THREE.Matrix4().makeRotationFromQuaternion(whole)).multiply(holds).decompose(new THREE.Vector3(), within, new THREE.Vector3());
		const next = base.clone().invert().multiply(within).multiply(base).multiply(change);
		const { x, y, z } = new THREE.Euler().setFromQuaternion(next);
		return nearest([x, y, z].map((angle) => angle / DEGREES), was);
	};
}

/** The same turn in the numbers that lie nearest to the ones before, so that keyframes don't go the long way round. */
export function nearest([x, y, z], was) {
	const near = (angles) => angles.map((angle, i) => angle + 360 * Math.round((was[i] - angle) / 360));
	const far = (angles) => angles.reduce((sum, angle, i) => sum + Math.abs(angle - was[i]), 0);
	const [one, other] = [near([x, y, z]), near([x + 180, 180 - y, z + 180])];
	return (far(one) <= far(other) + 1e-6 ? one : other).map((angle) => Math.round(angle * 100) / 100 + 0);
}
