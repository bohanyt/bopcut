// The lights of a space, the shadows they cast, and its ground. `scene.js` says what they are.
//
// Every light with shadows sees the space once itself. What it sees is fitted to what casts a shadow, so the shadow of
// one small model is as sharp as that of a wide place. The shadows are drawn once for a picture, before all else.

import * as THREE from "three";
import { CANVAS_UNITS, MOST_SHADOWS, towardLight } from "./scene.js";
import { put } from "./shading.js";
import { wetShader } from "./wet.js";

/**
 * Points a side of a shadow's picture. three.js blurs an edge with a few samples, which over many points shows as
 * grain: a softer shadow takes a smaller picture, whose larger points are blurred as wide.
 */
const SIZES = [2048, 1024, 512, 256, 128, 64, 32];
/** A point light draws six, one for each way. */
const POINT_SIZES = SIZES.slice(1);
/** How far an edge is blurred to each side before a smaller picture is taken, and at most, in its points. */
const SOFT = 2.5;
const SOFTEST = 8;
/** Nothing further from what casts a shadow than this, in units, takes it. */
const REACH = 400;
/** Drawings a shadow's picture may go unused before it is let go of. */
const KEEP = 8;

const corners = ({ min, max }, matrix) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ center: new THREE.Vector3(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z).applyMatrix4(matrix), radius: 0 }));

/**
 * What a thing is within, its matrices up to date: balls of `center` and `radius`. The corners of its box, or, when
 * bones move it, its bones and what is around them.
 */
export function ballsOf(mesh) {
	if (!(mesh.isMesh || mesh.isLine || mesh.isPoints)) return [];
	if (mesh.isInstancedMesh || mesh.isBatchedMesh) {
		if (!mesh.boundingBox) mesh.computeBoundingBox();
		return mesh.boundingBox.isEmpty() ? [] : corners(mesh.boundingBox, mesh.matrixWorld);
	}
	const { geometry } = mesh;
	if (!geometry.boundingBox) geometry.computeBoundingBox();
	const box = geometry.boundingBox;
	if (!box || box.isEmpty()) return [];
	if (!mesh.isSkinnedMesh) return corners(box, mesh.matrixWorld);
	const radius = box.getSize(new THREE.Vector3()).length() * mesh.matrixWorld.getMaxScaleOnAxis() * 0.2;
	return mesh.skeleton.bones.map((bone) => ({ center: new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld), radius }));
}

/** The size of a shadow's picture and its blur, in its points, for an edge `softness` wide where it is `across` wide. */
function softOf(softness, across, sizes) {
	const points = (size) => (softness * size) / (2 * across);
	const size = sizes.find((each) => points(each) <= SOFT) ?? sizes.at(-1);
	return { size, radius: Math.min(SOFTEST, points(size)) };
}

/** The next larger of a few widths, so that a shadow does not shimmer while what casts it moves a little. */
const stepped = (width) => 2 ** (Math.ceil(Math.log2(Math.max(width, 1e-3)) * 4) / 4);
/** How far along the way down the shadow of something lands on the ground. */
const toGround = (height, down) => (down < 0 ? Math.min(REACH, Math.max(0, height) / Math.max(-down, 1e-3)) : 0);

/** The box in which a directional light sees all that casts shadows, turned as it shines. `floor`: the ground's height, or null. */
function sunFit(way, casters, takers, floor, softness) {
	const [x, y, z] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
	new THREE.Matrix4().lookAt(way, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)).extractBasis(x, y, z);
	const box = new THREE.Box3();
	let deepest = Infinity;
	for (const { center, radius } of casters.flat()) {
		const at = new THREE.Vector3(center.dot(x), center.dot(y), center.dot(z));
		box.expandByPoint(at.clone().addScalar(radius)).expandByPoint(at.clone().addScalar(-radius));
		if (floor !== null) deepest = Math.min(deepest, at.z - radius - toGround(center.y + radius - floor, -way.y));
	}
	for (const { center, radius } of takers.flat()) deepest = Math.min(deepest, center.dot(z) - radius);
	const half = stepped(Math.max(box.max.x - box.min.x, box.max.y - box.min.y) / 2 + softness);
	const { size, radius } = softOf(softness, half * 2, SIZES);
	// In whole points: an edge does not crawl along them while the box moves.
	const point = (half * 2) / size;
	const whole = (value) => Math.round(value / point) * point;
	const near = box.max.z + half * 0.05;
	const position = new THREE.Vector3();
	position.addScaledVector(x, whole((box.min.x + box.max.x) / 2)).addScaledVector(y, whole((box.min.y + box.max.y) / 2)).addScaledVector(z, near);
	return { position, half, far: near - Math.max(near - REACH, Math.min(deepest, box.min.z)) + half * 0.05, size, radius };
}

/**
 * From where to where a lamp in the space sees: from just before the nearest thing that casts a shadow to the furthest
 * it can fall on. `along`: the way a spot light shines; null for one that shines every way.
 */
function lampFit(from, along, casters, takers, floor) {
	const depth = ({ center }) => (along ? center.clone().sub(from).dot(along) : center.distanceTo(from));
	// A light beside a long wall, or in a room, is nearer to it than to its corners.
	const nearestOf = (balls) => {
		if (along) return Math.min(...balls.map((ball) => depth(ball) - ball.radius));
		const box = new THREE.Box3();
		for (const { center, radius } of balls) box.expandByPoint(center.clone().addScalar(radius)).expandByPoint(center.clone().addScalar(-radius));
		return box.distanceToPoint(from);
	};
	let [nearest, last, furthest, sum, count] = [Infinity, 0, 0, 0, 0];
	for (const balls of casters) {
		if (balls.every((ball) => depth(ball) + ball.radius <= 0)) continue;
		nearest = Math.min(nearest, nearestOf(balls));
		for (const ball of balls) {
			const at = Math.max(0, depth(ball));
			// Lower than the light: its shadow lands on the ground, further on.
			const height = from.y - ball.center.y - ball.radius;
			const down = floor !== null && ball.center.y < from.y ? Math.max(1, (from.y - floor) / Math.max(height, 1e-3)) : 1;
			last = Math.max(last, at + ball.radius);
			furthest = Math.max(furthest, (at + ball.radius) * down);
			sum += at;
			count++;
		}
	}
	if (!count) return null;
	for (const taker of takers.flat()) furthest = Math.max(furthest, depth(taker) + taker.radius);
	// One that shines every way measures along the side of its cube, at most √3 shorter than straight to it.
	const near = Math.max(0.02, (nearest * 0.9) / (along ? 1 : Math.sqrt(3)));
	return { near, far: Math.max(near * 2, Math.min(last + REACH, furthest * 1.05)), middle: Math.max(near, sum / count) };
}

const newLamp = (kind) => (kind === "point" ? new THREE.PointLight() : kind === "spot" ? new THREE.SpotLight() : new THREE.DirectionalLight());

/** Moves a light's shadow off what casts it: `point` along the surface, and in depth, of which `depth` is one unit. */
function setOffsets(shadow, radius, point, depth) {
	shadow.radius = radius;
	shadow.normalBias = point * (1.5 + radius);
	shadow.bias = -(0.0025 + point) * depth;
}

/** Looks away from the space: of that drawing only the shadows are wanted. */
const AWAY = new THREE.PerspectiveCamera(1, 1, 1, 2);
AWAY.position.set(0, 1e6, 0);
AWAY.lookAt(0, 2e6, 1);
AWAY.updateMatrixWorld();

export class Lamps {
	/** What a drawing uses stays for so many drawings longer: for one of a space that shows soon. */
	longer = 0;
	/** How many lamps with their shadows' pictures were let go of so far. */
	dropped = 0;
	#kept = new Map();
	#drawings = 0;

	/** The `nth` light of a kind with a shadow's picture of this size: kept, since that picture is. */
	#lamp(kind, size, nth) {
		const key = `${kind}:${size}:${nth}`;
		let kept = this.#kept.get(key);
		if (!kept) {
			kept = { lamp: newLamp(kind), used: 0 };
			kept.lamp.shadow.mapSize.set(size, size);
			this.#kept.set(key, kept);
		}
		kept.used = this.#drawings + this.longer;
		return kept.lamp;
	}

	/**
	 * Lights `scene`. `casters` is what casts a shadow and `takers` what else they fall on, each a list of balls; `floor`
	 * is the height of the ground or null, `unit` a pixel of the canvas in units. Whether there are shadows to draw.
	 */
	light(scene, { lights, even }, { casters, takers, floor, unit }) {
		// An unseen drawing makes nothing of what shows older.
		if (!this.longer) this.#drawings++;
		let shadows = 0;
		const add = (light) => {
			// Every drawing of the picture has all the lights, whatever part of the space it draws.
			light.layers.enableAll();
			scene.add(light);
		};
		for (const { color, strength } of even) add(new THREE.AmbientLight(color, strength));
		for (const { kind, color, strength, from, target, angle, edge, shadow } of lights) {
			const at = new THREE.Vector3(from.x * unit, -from.y * unit, from.z * unit);
			const way = new THREE.Vector3(...towardLight(from, target));
			const softness = (shadow?.softness ?? 0) * unit;
			const half = (angle * Math.PI) / 360;
			let lamp = null;
			if (shadow && casters.length && shadows < MOST_SHADOWS) {
				if (kind === "directional") {
					const fit = sunFit(way, casters, takers, floor, softness);
					lamp = this.#lamp(kind, fit.size, shadows);
					lamp.position.copy(fit.position);
					Object.assign(lamp.shadow.camera, { left: -fit.half, right: fit.half, top: fit.half, bottom: -fit.half, near: 0, far: fit.far });
					setOffsets(lamp.shadow, fit.radius, (fit.half * 2) / fit.size, 1 / fit.far);
				} else {
					const isSpot = kind === "spot";
					const fit = lampFit(at, isSpot ? way.clone().negate() : null, casters, takers, floor);
					if (fit) {
						const { near, far, middle } = fit;
						const across = 2 * middle * (isSpot ? Math.tan(half) : 1);
						const { size, radius } = softOf(softness, across, isSpot ? SIZES : POINT_SIZES);
						lamp = this.#lamp(kind, size, shadows);
						Object.assign(lamp.shadow.camera, { near, far, fov: isSpot ? half * 2 * THREE.MathUtils.RAD2DEG : 90 });
						// The further away, the less of the depth a unit is: as much as in the middle of what casts.
						setOffsets(lamp.shadow, radius, across / size, (near * far) / ((far - near) * middle * middle));
					}
				}
				lamp?.shadow.camera.updateProjectionMatrix();
			}
			const lit = lamp ?? newLamp(kind);
			lit.castShadow = lamp !== null;
			if (lamp) {
				shadows++;
				lamp.shadow.intensity = shadow.opacity;
			}
			lit.color.set(color);
			// A lamp is as strong a canvas height away as a directional light of the same strength.
			lit.intensity = kind === "directional" ? strength : strength * CANVAS_UNITS * CANVAS_UNITS;
			if (kind !== "directional") lit.position.copy(at);
			else if (!lamp) lit.position.copy(way);
			if (kind === "spot") Object.assign(lit, { angle: half, penumbra: edge });
			if (kind !== "point") {
				lit.target.position.copy(lit.position).sub(way);
				scene.add(lit.target);
			}
			add(lit);
		}
		for (const [key, { lamp, used }] of this.#kept)
			if (this.#drawings - used >= KEEP) {
				this.dropped++;
				lamp.dispose();
				this.#kept.delete(key);
			}
		return shadows > 0;
	}

	/** Draws the shadows of what is on `layer`, seen from every light. The drawings after it use them. */
	drawShadows(gl, scene, layer) {
		AWAY.layers.set(layer);
		gl.shadowMap.needsUpdate = true;
		gl.render(scene, AWAY);
	}

	/** Lets go of the lamps that only a space to come has used. */
	letGoSoon() {
		for (const [key, { lamp, used }] of this.#kept)
			if (used > this.#drawings) {
				this.dropped++;
				lamp.dispose();
				this.#kept.delete(key);
			}
	}

	close() {
		for (const { lamp } of this.#kept.values()) lamp.dispose();
		this.#kept.clear();
	}
}

/**
 * The shadow of something whose `alpha` is see-through in part: as many of every 4 × 4 points are left out, in an order
 * in which each few beside each other are as see-through as all of them, so that the blur evens them out.
 */
export const fadedShadow = (alpha) => `
	{
		vec2 texel = mod( floor( gl_FragCoord.xy ), 4.0 );
		vec2 pair = floor( texel * 0.5 );
		float order = fract( pair.x * 0.5 + pair.y * pair.y * 0.75 ) * 0.25 + fract( texel.x * 0.5 + texel.y * texel.y * 0.75 );
		if ( ${alpha} <= order + 0.03125 ) discard;
	}`;

const faded = new WeakMap();

/** What a mesh casts its shadow with when its model fades; `nth` tells the models apart that fade at once. */
export function fadedCaster(material, nth, opacity) {
	let made = faded.get(material);
	if (!made) {
		made = [];
		faded.set(material, made);
		const own = made;
		material.addEventListener("dispose", () => own.forEach((depth) => depth.dispose()));
	}
	if (!made[nth]) {
		const depth = new THREE.MeshDepthMaterial();
		depth.onBeforeCompile = (shader) => {
			shader.fragmentShader = put(shader.fragmentShader, "#include <alphahash_fragment>", fadedShadow("opacity"));
		};
		depth.customProgramCacheKey = () => "space-faded-shadow";
		made[nth] = depth;
	}
	made[nth].opacity = opacity;
	return made[nth];
}

/**
 * The outer part of a coloured ground fades out. Its solid points are drawn with the models, the others after them.
 * `wet`: what a wet one is told (see wet.js), or null.
 */
function groundMaterial(isSolid, wet = null) {
	const material = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, transparent: !isSolid, depthWrite: isSolid });
	if (isSolid) material.defines = { ...material.defines, GROUND_SOLID: "" };
	material.onBeforeCompile = (shader) => {
		const declared = "#include <common>\nvarying vec2 vGround;";
		shader.vertexShader = put(put(shader.vertexShader, "#include <common>", declared), "#include <begin_vertex>", "#include <begin_vertex>\n\tvGround = position.xz;");
		shader.fragmentShader = put(
			put(shader.fragmentShader, "#include <common>", declared),
			"#include <color_fragment>",
			`#include <color_fragment>
	diffuseColor.a *= 1.0 - smoothstep( 0.5, 1.0, length( vGround ) );
	#ifdef GROUND_SOLID
		if ( diffuseColor.a < 0.996 ) discard;
	#else
		if ( diffuseColor.a <= 0.0 || diffuseColor.a >= 0.996 ) discard;
	#endif`,
		);
		if (wet) wetShader(shader, wet);
	};
	material.customProgramCacheKey = () => `space-ground-${isSolid}-${wet !== null}`;
	return material;
}

export class Ground {
	#plane = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
	#shadow = new THREE.Mesh(this.#plane, new THREE.ShadowMaterial({ opacity: 1, depthWrite: false }));
	#solid = new THREE.Mesh(this.#plane, groundMaterial(true));
	#soft = new THREE.Mesh(this.#plane, groundMaterial(false));
	#dry = [this.#solid.material, this.#soft.material];
	#wet = null;

	constructor() {
		for (const mesh of [this.#shadow, this.#solid, this.#soft]) mesh.receiveShadow = true;
	}

	/** What of the ground is drawn with the solid things, and what is the first of the see-through ones. */
	stand({ at, show, color, shadowColor, size, opacity }, unit) {
		const isBare = show === "shadow";
		const meshes = isBare ? [null, this.#shadow] : [this.#solid, this.#soft];
		for (const mesh of meshes) {
			if (!mesh) continue;
			mesh.position.set(at.x * unit, -at.y * unit, at.z * unit);
			// One that shows only shadows has no edge.
			mesh.scale.setScalar(isBare ? REACH * 4 : size * unit);
			mesh.material.color.set(isBare ? shadowColor : color);
			mesh.material.opacity = opacity;
		}
		return { solid: meshes[0], soft: meshes[1] };
	}

	/** Has the ground drawn with a wet surface, as `uniforms` say, or with the dry one again when there are none. */
	wear(uniforms) {
		if (uniforms) this.#wet ??= [true, false].map((isSolid) => groundMaterial(isSolid, uniforms));
		const [dry, wet] = [this.#dry, this.#wet];
		for (const [i, mesh] of [this.#solid, this.#soft].entries()) {
			mesh.material = uniforms ? wet[i] : dry[i];
			if (!uniforms) continue;
			const { material } = mesh;
			material.color.copy(dry[i].color);
			material.opacity = dry[i].opacity;
			const hasMask = uniforms.wetMask.value !== null;
			if ("WET_MASK" in (material.defines ?? {}) === hasMask) continue;
			material.defines = { ...material.defines };
			if (hasMask) material.defines.WET_MASK = "";
			else delete material.defines.WET_MASK;
			material.needsUpdate = true;
		}
	}

	close() {
		this.#plane.dispose();
		for (const material of [this.#shadow.material, ...this.#dry, ...(this.#wet ?? [])]) material.dispose();
	}
}
