// Puts the hands of a posed model on the parts they hold (see hold). Each arm is two bones, the upper arm
// and the forearm, turned in the plane of the shoulder, the elbow and the hand: the arm's pose says which
// way the elbow points, and a straight arm bends it down and back.
import * as THREE from "three";
import type { Hold } from "./hold";
import type { PreparedModel } from "./render";
import type { Model3dState } from "./state";

type Arm = { upper: THREE.Object3D; lower: THREE.Object3D; hand: THREE.Object3D };

/** The parts a part hangs from, nearest first: without the one the whole file hangs from, which is the model's own turn. */
export function partsAbove(model: PreparedModel, part: string): string[] {
	const above: string[] = [];
	for (let node = model.parts.get(part)?.node.parent; node && node !== model.root && node !== model.fileNode.node; node = node.parent) {
		if (model.parts.get(node.name)?.node === node) above.push(node.name);
	}
	return above;
}

/**
 * The names of a hold's two arm parts, or null when the hand does not hang from two parts. Names the hand does
 * not hang from in that order (another file, the other side) count as none given: the two parts right above it.
 */
export function armParts(model: PreparedModel, { hand, forearm, upperArm }: Pick<Hold, "hand" | "forearm" | "upperArm">): { forearm: string; upperArm: string } | null {
	const above = partsAbove(model, hand);
	const lower = forearm ? above.indexOf(forearm) : 0;
	const upper = upperArm ? above.indexOf(upperArm) : lower + 1;
	if (lower >= 0 && upper > lower && upper < above.length) return { forearm: above[lower], upperArm: above[upper] };
	return above.length > 1 ? { forearm: above[0], upperArm: above[1] } : null;
}

/** Whether an object is `top` or hangs from it. */
export const isBelow = (node: THREE.Object3D | null, top: THREE.Object3D): boolean => !!node && (node === top || isBelow(node.parent, top));

/** The arm of a hold and what it holds; null when a part is not there, or hangs from the arm itself. */
function armOf(model: PreparedModel, hold: Hold): (Arm & { names: string[]; object: THREE.Object3D }) | null {
	const names = armParts(model, hold);
	const object = model.parts.get(hold.object)?.node;
	if (!names || !object) return null;
	const node = (name: string) => model.parts.get(name)!.node;
	const upper = node(names.upperArm);
	return isBelow(object, upper) ? null : { upper, lower: node(names.forearm), hand: node(hold.hand), object, names: [names.upperArm, names.forearm] };
}

const at = (node: THREE.Object3D) => new THREE.Vector3().setFromMatrixPosition(node.matrixWorld);
const heldPoint = (object: THREE.Object3D, hold: Hold) => new THREE.Vector3(...hold.point).applyMatrix4(object.matrixWorld);
/** `v` without what goes along `axis` (of length 1). */
const across = (v: THREE.Vector3, axis: THREE.Vector3) => v.clone().addScaledVector(axis, -v.dot(axis));

/** A turn with x along `along` and z along `normal`, as far as that is square to it. */
function facing(along: THREE.Vector3, normal: THREE.Vector3): THREE.Quaternion {
	const z = across(normal, along).normalize();
	return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(along, z.clone().cross(along), z));
}

/** Turns a node by `turn`, a rotation in the world, about its own origin, so that `tip` lies along `way` from it. */
function turnNode(node: THREE.Object3D, turn: THREE.Quaternion, tip: THREE.Object3D, way: THREE.Vector3): void {
	// In the parent's space, through its matrix: a mirrored parent has no rotation of its own to go through.
	const parent = new THREE.Matrix4();
	if (node.parent) parent.copy(node.parent.matrixWorld).setPosition(0, 0, 0);
	const local = parent.clone().invert().multiply(new THREE.Matrix4().makeRotationFromQuaternion(turn)).multiply(parent);
	const rotation = new THREE.Quaternion();
	local.decompose(new THREE.Vector3(), rotation, new THREE.Vector3());
	node.quaternion.premultiply(rotation);
	node.updateMatrixWorld(true);
	// Under a part stretched along one axis no turn is the same inside as outside: the direction is put right.
	const inside = parent.invert();
	rotation.setFromUnitVectors(at(tip).sub(at(node)).applyMatrix4(inside).normalize(), way.clone().applyMatrix4(inside).normalize());
	node.quaternion.premultiply(rotation).normalize();
	node.updateMatrixWorld(true);
}

/**
 * Turns the arm so that the hand is at `target`, or as near as it reaches with the arm straight. `down` is
 * where an elbow with no side of its own goes. Answers how far off the hand is, in lengths of the arm.
 */
function bend({ upper, lower, hand }: Arm, target: THREE.Vector3, elbow: number, down: THREE.Vector3): number {
	const shoulder = at(upper), joint = at(lower), wrist = at(hand);
	const a = shoulder.distanceTo(joint), b = joint.distanceTo(wrist), arm = a + b;
	if (!(a > arm * 1e-4) || !(b > arm * 1e-4)) return 0;
	const upperWay = joint.clone().sub(shoulder).divideScalar(a), lowerWay = wrist.clone().sub(joint).divideScalar(b);
	const way = wrist.clone().sub(shoulder);
	// A hand folded back onto the shoulder has no direction: the upper arm's.
	if (way.length() < arm * 1e-4) way.copy(upperWay);
	way.normalize();
	const goal = target.clone().sub(shoulder);
	const distance = Math.max(Math.abs(a - b), arm * 1e-4, Math.min(arm, goal.length()));
	const goalWay = goal.length() < arm * 1e-4 ? way.clone() : goal.normalize();

	// Which way the elbow points: as posed, and the less it is bent there, the more down and back.
	const bent = across(joint.clone().sub(shoulder), way);
	const posed = bent.clone().normalize();
	let natural = across(down, way);
	if (natural.length() < 1e-3) natural = across(Math.abs(way.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0), way);
	natural.normalize();
	// Turned from the one to the other: halfway between nearly opposite sides there is no side to mix.
	const between = Math.atan2(way.dot(natural.clone().cross(posed)), natural.dot(posed));
	const side = natural.applyAxisAngle(way, between * THREE.MathUtils.smoothstep(bent.length() / arm, 0.005, 0.06));
	const normal = way.clone().cross(side);

	const goalSide = side.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(way, goalWay)).applyAxisAngle(goalWay, elbow);
	const goalNormal = goalWay.clone().cross(goalSide);
	const cos = Math.max(-1, Math.min(1, (a * a + distance * distance - b * b) / (2 * a * distance)));
	const goalUpper = goalWay.clone().multiplyScalar(cos).addScaledVector(goalSide, Math.sqrt(1 - cos * cos));
	const goalLower = goalWay.clone().multiplyScalar(distance).addScaledVector(goalUpper, -a).normalize();

	const upperTurn = facing(goalUpper, goalNormal).multiply(facing(upperWay, normal).invert());
	const lowerTurn = facing(goalLower, goalNormal).multiply(facing(lowerWay, normal).invert());
	turnNode(upper, upperTurn, lower, goalUpper);
	turnNode(lower, lowerTurn.multiply(upperTurn.invert()), hand, goalLower);
	return at(hand).distanceTo(goalWay.multiplyScalar(distance).add(shoulder)) / arm;
}

/** Puts every hand of `holds` on what it holds, as strongly as it holds it. The model is posed already. */
export function holdParts(model: PreparedModel, holds: readonly Hold[]): void {
	const left = holds.flatMap((hold) => {
		const arm = armOf(model, hold);
		return arm ? [{ hold, arm }] : [];
	});
	if (!left.length) return;
	model.root.updateWorldMatrix(true, true);
	// Down, and a little toward the character's back (it faces +z in its file).
	const down = new THREE.Vector3(0, -1, -0.5).normalize();
	if (model.root.parent) down.applyQuaternion(model.root.parent.getWorldQuaternion(new THREE.Quaternion()));
	while (left.length) {
		// A part that another hand carries is held once that hand is in place.
		const next = left.findIndex(({ arm }) => !left.some((other) => other.arm !== arm && isBelow(arm.object, other.arm.upper)));
		const [{ hold, arm }] = left.splice(Math.max(0, next), 1);
		const posed = [arm.upper, arm.lower].map((node) => ({ node, quaternion: node.quaternion.clone() }));
		const target = heldPoint(arm.object, hold);
		// Once is exact, unless a part above is stretched along one axis: then each time comes nearer.
		for (let turn = 0; turn < 8 && bend(arm, target, turn ? 0 : hold.elbow, down) > 1e-4; turn++);
		if (hold.strength < 1) for (const { node, quaternion } of posed) node.quaternion.slerpQuaternions(quaternion, node.quaternion.clone(), hold.strength);
		arm.upper.updateMatrixWorld(true);
		for (const name of arm.names) model.moved.add(name);
	}
}

/** Whether the arm of a hold is too short for where its part is, on a model posed with it. */
export function outOfReach(model: PreparedModel, hold: Hold): boolean {
	const arm = armOf(model, hold);
	if (!arm) return false;
	const shoulder = at(arm.upper), joint = at(arm.lower);
	return shoulder.distanceTo(heldPoint(arm.object, hold)) > (shoulder.distanceTo(joint) + joint.distanceTo(at(arm.hand))) * 1.001;
}
