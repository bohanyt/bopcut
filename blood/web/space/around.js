// Light from all around a space, brighter above than below, and something for metal and gloss to mirror: an open sky or
// a studio with lamps, which are not seen themselves, or a photo of a real place, which can be seen behind the space too.

import * as THREE from "three";
import { lightOfPhoto } from "./photo.js";

/** The latest few, so that colours that move do not fill the graphics card. */
const KEPT = 6;

/** The lamps of a studio: a wide one overhead, one beside the camera and a narrow one on the other side. */
const LAMPS = [
	{ at: [-1, 7, 2], size: [7, 5], strength: 5 },
	{ at: [-6, 2.5, 5], size: [4, 5], strength: 4 },
	{ at: [7, 1.5, -1], size: [1.2, 7], strength: 7 },
];

/** How wide a photo is taken to light with, which is blurred anyway, and to be seen: 8 bytes a point. */
const LIGHT_WIDE = 2048;
const SEEN_WIDE = 4096;
/**
 * Nothing in a photo lights more than this many times white: a sun of a few points, tens of thousands of times as bright,
 * would show as sparks in everything glossy. The sun's own light and shadow come from a light of the space.
 */
const BRIGHTEST = 512;
/** Photos kept at a time: each is tens of megabytes on the graphics card. */
const PHOTOS = 2;

/** A photo as a texture laid around the space: left to right once around, the horizon in the middle. */
function laid(picture, widest) {
	const { width, height, data } = lightOfPhoto(picture, widest, BRIGHTEST);
	const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType, THREE.EquirectangularReflectionMapping, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, THREE.LinearFilter, THREE.LinearFilter);
	texture.colorSpace = THREE.LinearSRGBColorSpace;
	texture.needsUpdate = true;
	return texture;
}

function newBall() {
	const ball = new THREE.Mesh(
		new THREE.SphereGeometry(1, 48, 24),
		new THREE.ShaderMaterial({
			uniforms: { photo: { value: null }, turn: { value: 0 }, strength: { value: 1 } },
			vertexShader: "varying vec3 way; void main() { way = position; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }",
			// Where three.js looks a direction up in such a picture, turned as it turns the light.
			fragmentShader: `uniform sampler2D photo; uniform float turn; uniform float strength; varying vec3 way;
void main() {
	vec3 to = normalize( way );
	float c = cos( turn ), s = sin( turn );
	to = vec3( to.x * c - to.z * s, to.y, to.x * s + to.z * c );
	vec2 at = vec2( atan( to.z, to.x ) * 0.15915494309189535 + 0.5, asin( clamp( to.y, - 1.0, 1.0 ) ) * 0.3183098861837907 + 0.5 );
	gl_FragColor = vec4( texture2D( photo, at ).rgb * strength, 1.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,
			side: THREE.BackSide,
			depthTest: false,
			depthWrite: false,
		}),
	);
	ball.frustumCulled = false;
	// Before everything else that is solid.
	ball.renderOrder = -1e6;
	return ball;
}

export class Around {
	/** How many lights were let go of so far. */
	dropped = 0;
	/** For each picture its light, and itself to be seen; the latest ones. */
	#photos = new Map();
	#ball = null;
	#kept = new Map();
	#generator = null;
	#dome = null;

	#room() {
		if (this.#dome) return this.#dome;
		const dome = new THREE.Mesh(
			new THREE.SphereGeometry(20, 32, 32),
			new THREE.ShaderMaterial({
				uniforms: { above: { value: new THREE.Color() }, below: { value: new THREE.Color() }, open: { value: 1 } },
				vertexShader: "varying vec3 way; void main() { way = position; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }",
				// The open sky is palest near the horizon; a room has walls between its ceiling and its floor.
				fragmentShader: `uniform vec3 above; uniform vec3 below; uniform float open; varying vec3 way;
void main() {
	float up = normalize( way ).y;
	vec3 sky = mix( mix( above, vec3( max( above.r, max( above.g, above.b ) ) ), 0.45 ), above, smoothstep( 0.0, 0.6, up ) );
	vec3 room = mix( mix( below, above, 0.5 ), above, smoothstep( 0.0, 0.9, up ) ) * 0.55;
	gl_FragColor = vec4( mix( mix( room, sky, open ), below * mix( 0.55, 1.0, open ), smoothstep( 0.04, -0.12, up ) ), 1.0 );
}`,
				side: THREE.BackSide,
				depthWrite: false,
				toneMapped: false,
			}),
		);
		const lamps = new THREE.Group();
		for (const { at, size, strength } of LAMPS) {
			const lamp = new THREE.Mesh(new THREE.PlaneGeometry(...size), new THREE.MeshBasicMaterial({ color: new THREE.Color().setScalar(strength), side: THREE.DoubleSide, toneMapped: false }));
			lamp.position.set(...at);
			lamp.lookAt(0, 0, 0);
			lamps.add(lamp);
		}
		return (this.#dome = { scene: new THREE.Scene().add(dome, lamps), dome, lamps });
	}

	#photo(picture) {
		const kept = this.#photos.get(picture) ?? { light: null, seen: null, laid: null };
		this.#photos.delete(picture);
		this.#photos.set(picture, kept);
		for (const [oldest, { light, seen }] of this.#photos) {
			if (this.#photos.size <= PHOTOS) break;
			this.#photos.delete(oldest);
			this.dropped++;
			light?.dispose();
			seen?.dispose();
		}
		return kept;
	}

	/** The photo itself, for behind everything: a ball about the camera, which moves with it. */
	behind({ photo: { picture, turn }, strength }, camera) {
		const kept = this.#photo(picture);
		kept.seen ??= laid(picture, SEEN_WIDE);
		const ball = (this.#ball ??= newBall());
		const { uniforms } = ball.material;
		[uniforms.photo.value, uniforms.turn.value, uniforms.strength.value] = [kept.seen, THREE.MathUtils.degToRad(turn), strength];
		ball.position.copy(camera.position);
		// So far away that the floor of a mirror picture, which cuts off all that lies under it, leaves the rest of it whole.
		ball.scale.setScalar(camera.far * 0.9);
		return ball;
	}

	/** Goes through working out a light that is not there yet, for its programs alone: what came out is thrown away. */
	compile(gl, scene, around) {
		const { photo, room, color, ground } = around;
		const key = `${room}|${color}|${ground}`;
		if (photo ? this.#photo(photo.picture).light : this.#kept.has(key)) return;
		this.light(gl, scene, around, true);
		if (photo) {
			const kept = this.#photo(photo.picture);
			kept.light.dispose();
			kept.light = null;
		} else {
			this.#kept.get(key).dispose();
			this.#kept.delete(key);
		}
	}

	/**
	 * Lights `scene` with what is around it; `scene.environment` and its turn have to be taken away again. `comesAgain`: the
	 * points of a photo are kept for the next time, since working them out is most of the work.
	 */
	light(gl, scene, { color, ground, room, strength, photo }, comesAgain = false) {
		if (photo) {
			const kept = this.#photo(photo.picture);
			if (!kept.light) {
				const texture = kept.laid ?? laid(photo.picture, LIGHT_WIDE);
				kept.light = (this.#generator ??= new THREE.PMREMGenerator(gl)).fromEquirectangular(texture);
				texture.dispose();
				kept.laid = comesAgain ? texture : null;
			}
			scene.environment = kept.light.texture;
			scene.environmentRotation.set(0, THREE.MathUtils.degToRad(photo.turn), 0);
			// At a strength of 1 it lights as it was taken.
			scene.environmentIntensity = strength;
			return;
		}
		const key = `${room}|${color}|${ground}`;
		let target = this.#kept.get(key);
		this.#kept.delete(key);
		if (!target) {
			const made = this.#room();
			const { above, below, open } = made.dome.material.uniforms;
			above.value.set(color);
			below.value.set(ground);
			open.value = room === "studio" ? 0 : 1;
			made.lamps.visible = room === "studio";
			target = (this.#generator ??= new THREE.PMREMGenerator(gl)).fromScene(made.scene, 0.02);
		}
		this.#kept.set(key, target);
		for (const [oldest, unused] of this.#kept) {
			if (this.#kept.size <= KEPT) break;
			this.#kept.delete(oldest);
			this.dropped++;
			unused.dispose();
		}
		scene.environment = target.texture;
		// An even light of this strength lights as much.
		scene.environmentIntensity = strength / Math.PI;
	}

	close() {
		for (const target of this.#kept.values()) target.dispose();
		this.#kept.clear();
		for (const { light, seen } of this.#photos.values()) {
			light?.dispose();
			seen?.dispose();
		}
		this.#photos.clear();
		this.#ball?.geometry.dispose();
		this.#ball?.material.dispose();
		this.#generator?.dispose();
		this.#dome?.scene.traverse((mesh) => {
			mesh.geometry?.dispose();
			mesh.material?.dispose();
		});
	}
}
