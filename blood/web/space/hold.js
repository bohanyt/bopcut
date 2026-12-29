// Hands that hold a part of their own model: `hold.<hand>.<what>` (docs of the package `model`). The arm is worked out
// after the animation and all parts are where they belong, so whatever moves the thing moves the hand with it.

import * as THREE from "three";

/** An elbow that lies less than this share of the upper arm beside the line to the hand has no way of its own, and one over the second share has. */
const STRAIGHT = 0.04;
const BENT = 0.16;
/** Where such an elbow goes: down and a little back, for somebody who faces +z. */
const DOWN_AND_BACK = new THREE.Vector3(0, -1, -0.4).normalize();

const vector = () => new THREE.Vector3();

/** Where a node is in its model, by the turns and places of those above it. */
function placeIn(root, object) {
	const matrix = new THREE.Matrix4();
	for (let each = object; each && each !== root.parent; each = each.parent) {
		each.updateMatrix();
		matrix.premultiply(each.matrix);
	}
	return matrix;
}

const isWithin = (object, above) => {
	for (let each = object; each; each = each.parent) if (each === above) return true;
	return false;
};

/** The two parts that bend for a hand: those with these names, else the two named parts right above it. */
function armOf(hand, { forearm, upperArm }, parts) {
	const named = new Set([...parts.values()].map(({ object }) => object));
	const above = [];
	for (let each = hand.parent; each; each = each.parent) if (named.has(each)) above.push(each);
	const own = (name, among) => among.find((each) => each === parts.get(name)?.object);
	const lower = own(forearm, above) ?? above[0];
	const upper = own(upperArm, above.slice(above.indexOf(lower) + 1)) ?? above[above.indexOf(lower) + 1];
	return upper ? { lower, upper } : null;
}

/** Turns a node by a turn of the whole model. */
function turnBy(object, turn, root) {
	const above = placeIn(root, object.parent).setPosition(0, 0, 0);
	const within = new THREE.Quaternion();
	above.clone().invert().multiply(new THREE.Matrix4().makeRotationFromQuaternion(turn)).multiply(above).decompose(vector(), within, vector());
	object.quaternion.premultiply(within);
}

const fromTo = (a, b) => new THREE.Quaternion().setFromUnitVectors(a.clone().normalize(), b.clone().normalize());
const at = (matrix) => vector().setFromMatrixPosition(matrix);

/**
 * Bends the arms of the hands that hold something. `parts` are those of a model that is posed already (model.js); answers
 * the names of the hands that do.
 */
export function holdParts({ root, parts }, holds) {
	const found = holds.flatMap(([name, hold]) => {
		const [hand, thing] = [parts.get(name)?.object, parts.get(hold.object)?.object];
		const arm = hand && thing && hold.strength > 0 ? armOf(hand, hold, parts) : null;
		// What hangs on the arm goes where the arm goes.
		return arm && !isWithin(thing, arm.upper) ? [{ name, hand, thing, hold, ...arm }] : [];
	});
	// What another hand carries goes there first.
	found.sort((a, b) => Number(isWithin(a.thing, b.upper)) - Number(isWithin(b.thing, a.upper)));
	for (const one of found) reach(root, one);
	return found.map(({ name }) => name);
}

function reach(root, { hand, thing, hold, lower, upper }) {
	const [shoulder, elbow, wrist] = [upper, lower, hand].map((object) => at(placeIn(root, object)));
	const to = vector().set(...hold.position).applyMatrix4(placeIn(root, thing));
	const [long, short] = [elbow.distanceTo(shoulder), wrist.distanceTo(elbow)];
	const way = to.clone().sub(shoulder);
	if (!(long > 1e-6 && short > 1e-6 && way.length() > 1e-6)) return;
	const far = Math.min(long + short, Math.max(Math.abs(long - short), way.length()));
	way.normalize();
	const before = [upper.quaternion.clone(), lower.quaternion.clone()];

	// The elbow as the pose has it, seen from the line to the hand, goes along with that line.
	const line = wrist.clone().sub(shoulder).normalize();
	const beside = elbow.clone().sub(shoulder).projectOnPlane(line);
	const own = THREE.MathUtils.smoothstep(beside.length() / long, STRAIGHT, BENT);
	const turned = beside.normalize().applyQuaternion(fromTo(line, way)).multiplyScalar(own);
	const usual = DOWN_AND_BACK.clone().projectOnPlane(way);
	if (usual.length() < 1e-3) usual.set(0, -1, 0).projectOnPlane(way);
	const aside = turned.addScaledVector(usual.normalize(), 1 - own);
	if (aside.length() < 1e-6) aside.copy(usual);
	aside.projectOnPlane(way).normalize().applyAxisAngle(way, THREE.MathUtils.degToRad(hold.elbow));

	const along = (long * long + far * far - short * short) / (2 * far);
	const out = Math.sqrt(Math.max(0, long * long - along * along));
	const bent = shoulder.clone().addScaledVector(way, along).addScaledVector(aside, out);
	turnBy(upper, fromTo(elbow.clone().sub(shoulder), bent.clone().sub(shoulder)), root);
	const [elbowNow, wristNow] = [lower, hand].map((object) => at(placeIn(root, object)));
	turnBy(lower, fromTo(wristNow.sub(elbowNow), shoulder.clone().addScaledVector(way, far).sub(elbowNow)), root);
	if (hold.strength < 1) {
		upper.quaternion.copy(before[0].slerp(upper.quaternion, hold.strength));
		lower.quaternion.copy(before[1].slerp(lower.quaternion, hold.strength));
	}
}
