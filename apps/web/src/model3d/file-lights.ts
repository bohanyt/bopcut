// The lamps in the files of a 3D scene's models. Files saved from one scene each bring its lamps along: the
// same sun in ten of them lights the scene once, as it did where they were made.
import * as THREE from "three";
import { type PreparedModel, shinesAt } from "./render";

/** A lamp of a posed model that stands in the scene, its matrices up to date. `clip` tells the clips apart. */
export type FileLamp = { light: THREE.Light; clip: number; model: Pick<PreparedModel, "fileNode"> };
type Lamp = {
	light: THREE.Light;
	clip: number;
	at: THREE.Vector3;
	/** The way it shines in the scene, and in its file; null for a lamp that shines every way. */
	shines: THREE.Vector3 | null;
	inFile: THREE.Vector3 | null;
};

/**
 * Lamps that belong to the blocks of a building (minecraft/building-glb writes `perBlock` on them) light as many blocks
 * around them at every size: seen small, such a model would burn out in lamps made for its real size. For a posed
 * model that stands in its scene.
 */
export function fitLamps(posed: THREE.Object3D): void {
	const size = new THREE.Vector3();
	posed.traverse((part) => {
		if (!(part instanceof THREE.PointLight) || !part.userData.perBlock) return;
		const own = (part.userData.own ??= { intensity: part.intensity, distance: part.distance }) as { intensity: number; distance: number };
		part.updateWorldMatrix(true, false);
		const scale = Math.cbrt(Math.abs(part.getWorldScale(size).x * size.y * size.z));
		part.intensity = own.intensity * scale * scale;
		part.distance = own.distance * scale;
	});
}

/** Strengths, cones and places (in the 3D code's units) this near are the same: files round them. */
const NEAR = 0.01;
const SAME_WAY = Math.cos(THREE.MathUtils.degToRad(1));

const near = (a: number, b: number) => Math.abs(a - b) <= NEAR * Math.max(1, Math.abs(a), Math.abs(b));
const sameWay = (a: THREE.Vector3 | null, b: THREE.Vector3 | null) => (a && b ? a.dot(b) >= SAME_WAY : a === b);

function lampOf({ light, clip, model: { fileNode } }: FileLamp): Lamp {
	const at = new THREE.Vector3().setFromMatrixPosition(light.matrixWorld);
	if (!shinesAt(light)) return { light, clip, at, shines: null, inFile: null };
	const shines = new THREE.Vector3().setFromMatrixPosition(light.target.matrixWorld).sub(at).normalize();
	// Where the clip stands, and its own turn, are above the file's node or on it: taken off again.
	const turned = fileNode.node.getWorldQuaternion(new THREE.Quaternion()).invert();
	return { light, clip, at, shines, inFile: shines.clone().applyQuaternion(turned).applyQuaternion(fileNode.quaternion) };
}

/** Whether two files' lamps are one: a sun by the way it shines, however its clip is turned; another lamp by where it is. */
function isSame(a: Lamp, b: Lamp): boolean {
	const [one, two] = [a.light, b.light];
	if (one.type !== two.type || !near(one.intensity, two.intensity)) return false;
	if (!near(one.color.r, two.color.r) || !near(one.color.g, two.color.g) || !near(one.color.b, two.color.b)) return false;
	if (one instanceof THREE.AmbientLight) return true;
	if (one instanceof THREE.DirectionalLight) return sameWay(a.inFile, b.inFile) || sameWay(a.shines, b.shines);
	if (a.at.distanceTo(b.at) > NEAR) return false;
	if (one instanceof THREE.PointLight && two instanceof THREE.PointLight) return near(one.distance, two.distance);
	return one instanceof THREE.SpotLight && two instanceof THREE.SpotLight && sameWay(a.shines, b.shines)
		&& near(one.distance, two.distance) && near(one.angle, two.angle) && near(one.penumbra, two.penumbra);
}

/** How far a clip turned its lamp away from the way it shines in the file. */
const straightness = ({ shines, inFile }: Lamp) => (shines && inFile ? shines.dot(inFile) : 1);

/**
 * Which of the files' lamps light the scene. Of one that several clips bring, the one least turned with its
 * clip counts; two equal lamps in one file are two. Answers how to put the lamps back.
 */
export function lightWithFiles(lamps: readonly FileLamp[]): () => void {
	const groups: Lamp[][] = [];
	for (const lamp of lamps.map(lampOf)) {
		const group = groups.find((group) => isSame(group[0], lamp) && group.every(({ clip }) => clip !== lamp.clip));
		if (group) group.push(lamp);
		else groups.push([lamp]);
	}
	for (const group of groups) {
		const [first, ...others] = group;
		const counts = others.reduce((best, lamp) => (straightness(lamp) > straightness(best) + 1e-6 ? lamp : best), first);
		for (const lamp of group) {
			// Every render of the picture has all the lights, whatever of the scene it draws.
			if (lamp === counts) lamp.light.layers.enableAll();
			else lamp.light.layers.disableAll();
		}
	}
	return () => { for (const { light } of lamps) light.layers.set(0); };
}
