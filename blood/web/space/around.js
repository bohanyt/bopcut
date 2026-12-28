// Light from all around a space, brighter above than below, and something for metal and gloss to mirror: an open sky or
// a studio with lamps. Neither is seen itself.

import * as THREE from "three";

/** The latest few, so that colours that move do not fill the graphics card. */
const KEPT = 6;

/** The lamps of a studio: a wide one overhead, one beside the camera and a narrow one on the other side. */
const LAMPS = [
	{ at: [-1, 7, 2], size: [7, 5], strength: 5 },
	{ at: [-6, 2.5, 5], size: [4, 5], strength: 4 },
	{ at: [7, 1.5, -1], size: [1.2, 7], strength: 7 },
];

export class Around {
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

	/** Lights `scene` with what is around it; `scene.environment` has to be taken away again. */
	light(gl, scene, { color, ground, room, strength }) {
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
			unused.dispose();
		}
		scene.environment = target.texture;
		// An even light of this strength lights as much.
		scene.environmentIntensity = strength / Math.PI;
	}

	close() {
		for (const target of this.#kept.values()) target.dispose();
		this.#kept.clear();
		this.#generator?.dispose();
		this.#dome?.scene.traverse((mesh) => {
			mesh.geometry?.dispose();
			mesh.material?.dispose();
		});
	}
}
