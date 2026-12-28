// What stands around a 3D scene: light from every side that is brighter above than below, and something for metal and
// gloss to mirror (a `surroundings` light, space3d/lights.ts). A drawn sky or studio is never seen itself; a 360°
// photo of a real place lights the same way, and can be shown behind the scene too.
import * as THREE from "three";
import type { SceneSurroundings } from "@/space3d/lights";
import { lightAsHalves, type StoredPicture } from "./hdr";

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

/**
 * How wide a photo is taken to light with, and to be seen: its light falls on everything blurred, the photo behind the
 * scene is looked at. Both are light as the graphics card holds it, 8 bytes a pixel.
 */
const LIGHT_WIDE = 2048;
const SEEN_WIDE = 4096;
/**
 * Nothing in a photo lights more than this many times white: a sun of a few pixels, tens of thousands of times as
 * bright, would show as sparks in everything glossy. The sun's own light and shadow come from a light clip.
 */
const BRIGHTEST = 512;
/** Photos kept at a time: each is tens of megabytes on the graphics card. */
const MOST_PHOTOS = 2;

type Photo = { light?: THREE.WebGLRenderTarget; seen?: THREE.DataTexture };
const photos = new Map<StoredPicture, Photo>();

function photoOf(pixels: StoredPicture): Photo {
	const photo = photos.get(pixels) ?? {};
	photos.delete(pixels);
	photos.set(pixels, photo);
	for (const [oldest, unused] of photos) {
		if (photos.size <= MOST_PHOTOS) break;
		photos.delete(oldest);
		unused.light?.dispose();
		unused.seen?.dispose();
	}
	return photo;
}

/** A photo as a texture laid around the scene: left to right once around, the horizon in the middle. */
function around(pixels: StoredPicture, widest: number): THREE.DataTexture {
	const { width, height, data } = lightAsHalves(pixels, widest, BRIGHTEST);
	const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType, THREE.EquirectangularReflectionMapping, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, THREE.LinearFilter, THREE.LinearFilter);
	texture.colorSpace = THREE.LinearSRGBColorSpace;
	texture.needsUpdate = true;
	return texture;
}

/** What a scene's things mirror and are lit by from a 360° photo. Works it out first when it is not kept. */
export function photoMap(gl: THREE.WebGLRenderer, pixels: StoredPicture): THREE.Texture {
	const photo = photoOf(pixels);
	if (!photo.light) {
		const texture = around(pixels, LIGHT_WIDE);
		photo.light = (generator ??= new THREE.PMREMGenerator(gl)).fromEquirectangular(texture);
		texture.dispose();
	}
	return photo.light.texture;
}

let behind: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> | undefined;

/**
 * The photo itself, to draw behind everything else of the scene: a ball about the camera, so far away that it does
 * not move as the camera does. `turn`: radians it is turned, as the light from it is; `strength`: as the light's.
 */
export function photoBehind(pixels: StoredPicture, turn: number, strength: number): THREE.Mesh {
	const photo = photoOf(pixels);
	photo.seen ??= around(pixels, SEEN_WIDE);
	behind ??= new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new THREE.ShaderMaterial({
		uniforms: { photo: { value: null }, turn: { value: 0 }, strength: { value: 1 } },
		vertexShader: "varying vec3 way; void main() { way = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
		// Where three.js looks a direction up in such a picture (equirectUv), turned as it turns the light (envMapRotation).
		fragmentShader: `uniform sampler2D photo; uniform float turn; uniform float strength; varying vec3 way;
void main() {
	vec3 to = normalize(way);
	float c = cos(turn), s = sin(turn);
	to = vec3(to.x * c - to.z * s, to.y, to.x * s + to.z * c);
	vec2 at = vec2(atan(to.z, to.x) * 0.15915494309189535 + 0.5, asin(clamp(to.y, -1.0, 1.0)) * 0.3183098861837907 + 0.5);
	gl_FragColor = vec4(texture2D(photo, at).rgb * strength, 1.0);
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,
		side: THREE.BackSide, depthTest: false, depthWrite: false,
	}));
	behind.material.uniforms.photo.value = photo.seen;
	behind.material.uniforms.turn.value = turn;
	behind.material.uniforms.strength.value = strength;
	behind.frustumCulled = false;
	// Before everything else that is solid.
	behind.renderOrder = -1e6;
	return behind;
}

/** Lets go of all of it (for a closed project or new graphics). */
export function releaseSurroundings(): void {
	for (const { light, seen } of photos.values()) {
		light?.dispose();
		seen?.dispose();
	}
	photos.clear();
	behind?.geometry.dispose();
	behind?.material.dispose();
	behind = undefined;
	for (const target of kept.values()) target.dispose();
	kept.clear();
	generator?.dispose();
	generator = undefined;
	made?.dome.geometry.dispose();
	made?.dome.material.dispose();
	for (const lamp of made?.lamps.children ?? []) if (lamp instanceof THREE.Mesh) { lamp.geometry.dispose(); lamp.material.dispose(); }
	made = undefined;
}
