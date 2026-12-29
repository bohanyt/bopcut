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
/** A part without a shape of its own, as a hand that is the end of a block, goes on from the one above it by this share. */
const GOES_ON = 0.3;
const LIMB = /^(Body|Chest|Head|(Arm|Forearm|Hand|Leg|Shin)[RL])$/;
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
			const turn = turning(object, parts.get(name)?.rotation ?? [0, 0, 0], camera, { pivot, end, seen }, isMirrored);
			out.set(name, { from, to, turned: turn });
		}
		holder.clear();
		return out;
	}

	/**
	 * Where a hand takes hold of a part of its model: `{ at, reaches }`, `at` in the part's directions and units. A hand
	 * that is at the part holds it right there, another one takes the nearest place on it. Null when there is nothing to
	 * hold, or it hangs on the same arm.
	 */
	async grip(clip, second, hand, thing) {
		const first = this.#layer(clip, second);
		if (!first) return null;
		const { model } = await this.#look.file(first.layer.name);
		const { layer } = this.#layer(clip, second) ?? {};
		if (!layer) return null;
		const [own, held] = [hand, thing].map((name) => model.parts.get(name)?.object);
		const arm = own && aboveIn(model, own).slice(0, 2);
		if (!held || !(arm?.length > 1) || isBelow(held, arm[1])) return null;
		const settings = modelOf(layer.settings.all());
		const middle = this.#tipsOf(layer.name, model, [hand]).get(hand).clone().divideScalar(PAST_MIDDLE);
		// As the hand is before it takes it.
		pose(model, { ...settings, placement: "file", holds: settings.holds.filter(([name]) => name !== hand) }, animationClock(settings, layer.seconds ?? 0));
		model.root.updateWorldMatrix(true, true);
		const at = (object) => new THREE.Vector3().setFromMatrixPosition(object.matrixWorld);
		const wrist = at(own);
		const palm = middle.applyMatrix4(own.matrixWorld).distanceTo(wrist);
		const spot = nearestOn(model, held, wrist);
		const [upper, lower] = [arm[1], arm[0]].map(at);
		const to = spot && wrist.distanceTo(spot) > palm * 1.3 ? spot.clone().add(wrist.clone().sub(spot).setLength(palm)) : wrist;
		const long = upper.distanceTo(lower) + lower.distanceTo(wrist);
		return { at: held.worldToLocal(to.clone()).toArray().map((x) => Math.round(x * 10000) / 10000 + 0), reaches: to.distanceTo(upper) <= long * 1.001 };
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

/** The named parts above one, the nearest first. */
function aboveIn({ parts }, object) {
	const named = new Set([...parts.values()].map((part) => part.object));
	const out = [];
	for (let each = object.parent; each; each = each.parent) if (named.has(each)) out.push(each);
	return out;
}
const isBelow = (object, above) => object === above || (!!object.parent && isBelow(object.parent, above));

/** The bone, or the mesh itself, that moves a corner most. */
function moverOf(mesh, i) {
	const { skinIndex, skinWeight } = mesh.geometry.attributes;
	if (!mesh.isSkinnedMesh || !skinIndex || !skinWeight) return mesh;
	let most = 0;
	for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, most)) most = k;
	return mesh.skeleton.bones[skinIndex.getComponent(i, most)];
}

/** The place on what is drawn of a part that is nearest to `to`; null for one without a shape. Of a body the next limb is not the same part. */
function nearestOn({ root, parts }, part, to) {
	const limbs = new Set([...parts].filter(([name]) => LIMB.test(name)).map(([, { object }]) => object));
	const known = new Map([[part, true]]);
	const isOwn = (object) => {
		if (!object) return false;
		if (!known.has(object)) known.set(object, !limbs.has(object) && isOwn(object.parent));
		return known.get(object);
	};
	const [triangle, on, best] = [new THREE.Triangle(), new THREE.Vector3(), new THREE.Vector3()];
	let least = Infinity;
	const corners = [triangle.a, triangle.b, triangle.c];
	root.traverse((mesh) => {
		const places = mesh.isMesh && mesh.visible && mesh.geometry.attributes.position;
		if (!places) return;
		const { index } = mesh.geometry;
		const many = Math.floor((index?.count ?? places.count) / 3);
		const step = Math.max(1, Math.ceil(many / MOST));
		for (let i = 0; i < many; i += step) {
			const corner = (k) => (index ? index.getX(i * 3 + k) : i * 3 + k);
			if (!isOwn(moverOf(mesh, corner(0)))) continue;
			corners.forEach((place, k) => mesh.getVertexPosition(corner(k), place).applyMatrix4(mesh.matrixWorld));
			triangle.closestPointToPoint(to, on);
			const far = on.distanceToSquared(to);
			if (far < least) {
				least = far;
				best.copy(on);
			}
		}
	});
	return least < Infinity ? best : null;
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
		const step = Math.max(1, Math.ceil(at.count / MOST));
		for (let i = 0; i < at.count; i += step) {
			const owner = ownerOf(moverOf(mesh, i));
			if (!owner) continue;
			mesh.getVertexPosition(i, place).applyMatrix4(mesh.matrixWorld).applyMatrix4(back.get(owner));
			boxes.get(owners.get(owner)).expandByPoint(place);
		}
	});
	const further = (name) => {
		const object = model.parts.get(name)?.object;
		if (!object) return new THREE.Vector3();
		const [own, above] = [object, object.parent].map((one) => new THREE.Vector3().setFromMatrixPosition(one.matrixWorld));
		return own.addScaledVector(own.clone().sub(above), GOES_ON).applyMatrix4(back.get(object));
	};
	return new Map([...boxes].map(([name, box]) => [name, box.isEmpty() ? further(name) : box.getCenter(new THREE.Vector3()).multiplyScalar(PAST_MIDDLE)]));
}

/** What a part's turns are after it was turned about where it hangs, as the camera sees it. `end` is where it goes to. */
function turning(object, rotation, camera, { pivot, end, seen }, isMirrored) {
	const change = changeOf(rotation);
	// As the file and its animation have it.
	const base = object.quaternion.clone().multiply(change.clone().invert());
	const holds = object.parent.matrixWorld.clone().setPosition(0, 0, 0);
	const [right, above, back] = [0, 1, 2].map((i) => new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, i).normalize());
	// Turned about the way the camera looks, an arm at the side of somebody seen from the front only leans. One that points
	// nearly at the camera has to go around the line to the camera, or it would not go around in the picture.
	const sight = camera.position.clone().sub(pivot).normalize();
	const far = (way) => new THREE.Vector3().crossVectors(way, back).length();
	const toward = far(end.clone().sub(pivot).normalize()) > 2 * far(sight) ? back : sight;
	const was = rotation.map((angle) => angle / DEGREES);
	const about = (axis, degrees) => new THREE.Quaternion().setFromAxisAngle(axis, degrees * DEGREES);
	const sense = isMirrored ? -1 : 1;
	const clock = (degrees) => about(toward, -degrees * sense);
	/** Which way the part goes in the picture after such a turn. One that points at the camera goes nowhere. */
	const wayAfter = (degrees) => {
		const [from, to] = [seen(pivot), seen(end.clone().sub(pivot).applyQuaternion(clock(degrees)).add(pivot))];
		return from && to && Math.hypot(to[0] - from[0], to[1] - from[1]) > 4 ? Math.atan2(to[1] - from[1], to[0] - from[0]) / DEGREES : null;
	};
	/** Beside the middle of the picture a part that comes nearer goes further there than it is turned. */
	const made = (around) => {
		const start = wayAfter(0);
		let turn = around;
		for (let i = 0; i < 12 && around && start !== null; i++) {
			const now = wayAfter(turn);
			if (now === null) return around;
			turn += 0.75 * (((((around - (now - start)) % 360) + 540) % 360) - 180);
		}
		return turn;
	};
	return ({ around = 0, right: aside = 0, up = 0 }) => {
		const whole = clock(made(around)).multiply(about(above, aside * sense)).multiply(about(right, -up));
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
