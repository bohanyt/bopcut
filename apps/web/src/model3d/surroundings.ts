// What stands around a 3D scene without being seen: light from every side that is brighter above than below, and
// something for metal and gloss to mirror (a `surroundings` light, space3d/lights.ts).
import * as THREE from "three";
import type { SceneSurroundings } from "@/space3d/lights";

/** The latest few, so a scene whose colors stay makes its own once, and moving colors do not fill the graphics card. */
const MOST_KEPT = 6;
const kept = new Map<string, THREE.WebGLRenderTarget>();
let generator: THREE.PMREMGenerator | undefined;

type Dome = { scene: THREE.Scene; dome: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>; lamps: THREE.Group };
let made: Dome | undefined;

/** Lamps of a photo studio: a wide one overhead, one beside the camera and a narrow strip on the other side. */
const LAMPS: { at: [number, number, number]; size: [number, number]; strength: number }[] = [
	{ at: [-1, 7, 2], size: [7, 5], strength: 5 }, { at: [-6, 2.5, 5], size: [4, 5], strength: 4 }, { at: [7, 1.5, -1], size: [1.2, 7], strength: 7 },
];

function theDome(): Dome {
	if (made) return made;
	const dome = new THREE.Mesh(new THREE.SphereGeometry(20, 32, 32), new THREE.ShaderMaterial({
		uniforms: { above: { value: new THREE.Color() }, below: { value: new THREE.Color() }, open: { value: 1 } },
		vertexShader: "varying vec3 way; void main() { way = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
		// The open sky is palest near the horizon; a room has walls between its ceiling and its floor.
		fragmentShader: `uniform vec3 above; uniform vec3 below; uniform float open; varying vec3 way;
void main() {
	float up = normalize(way).y;
	vec3 sky = mix(mix(above, vec3(max(above.r, max(above.g, above.b))), 0.45), above, smoothstep(0.0, 0.6, up));
	vec3 room = mix(mix(below, above, 0.5), above, smoothstep(0.0, 0.9, up)) * 0.55;
	gl_FragColor = vec4(mix(mix(room, sky, open), below * mix(0.55, 1.0, open), smoothstep(0.04, -0.12, up)), 1.0);
}`,
		side: THREE.BackSide, depthWrite: false, toneMapped: false,
	}));
	const lamps = new THREE.Group();
	for (const { at, size, strength } of LAMPS) {
		const lamp = new THREE.Mesh(new THREE.PlaneGeometry(...size), new THREE.MeshBasicMaterial({ color: new THREE.Color().setScalar(strength), side: THREE.DoubleSide, toneMapped: false }));
		lamp.position.set(...at);
		lamp.lookAt(0, 0, 0);
		lamps.add(lamp);
	}
	const scene = new THREE.Scene();
	scene.add(dome, lamps);
	return (made = { scene, dome, lamps });
}

/** What a scene's things mirror and are lit by from around. Draws it first when it is not kept. */
export function surroundingsMap(gl: THREE.WebGLRenderer, { color, ground, room }: Pick<SceneSurroundings, "color" | "ground" | "room">): THREE.Texture {
	const key = `${room}|${color}|${ground}`;
	let target = kept.get(key);
	kept.delete(key);
	if (!target) {
		const { scene, dome, lamps } = theDome();
		dome.material.uniforms.above.value.set(color);
		dome.material.uniforms.below.value.set(ground);
		dome.material.uniforms.open.value = room === "studio" ? 0 : 1;
		lamps.visible = room === "studio";
		target = (generator ??= new THREE.PMREMGenerator(gl)).fromScene(scene, 0.02);
	}
	kept.set(key, target);
	for (const [oldest, unused] of kept) {
		if (kept.size <= MOST_KEPT) break;
		kept.delete(oldest);
		unused.dispose();
	}
	return target.texture;
}

/** Lets go of all of it (for a closed project or new graphics). */
export function releaseSurroundings(): void {
	for (const target of kept.values()) target.dispose();
	kept.clear();
	generator?.dispose();
	generator = undefined;
	made?.dome.geometry.dispose();
	made?.dome.material.dispose();
	for (const lamp of made?.lamps.children ?? []) if (lamp instanceof THREE.Mesh) { lamp.geometry.dispose(); lamp.material.dispose(); }
	made = undefined;
}
