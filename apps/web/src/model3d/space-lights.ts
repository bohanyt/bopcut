// The lights of a 3D scene, the shadows they cast and its ground (space3d/lights.ts says what they are).
// Every light with shadows sees the scene once itself: what it sees is fitted to what casts a shadow, so the
// shadow of one small model is as sharp as that of a large scene. The shadow maps are drawn once for a
// picture (`drawShadows`), before any of the renders the picture is made of.
import * as THREE from "three";
import { MOST_SHADOWS, type SceneGround, type SceneLight, type SceneLights, towardLight } from "@/space3d/lights";
import { CANVAS_UNITS } from "@/space3d/units";
import { maskTexture, setWet, type WetUniforms, wetShader, wetUniforms } from "./mirror";

/**
 * Texels a side of a shadow map. three.js blurs an edge with a few samples, which over many texels show as
 * grain: a softer shadow takes a smaller map, whose larger texels are blurred as wide.
 */
const MAP_SIZES = [2048, 1024, 512, 256, 128, 64, 32];
/** A point light draws six, one for each way. */
const POINT_MAP_SIZES = MAP_SIZES.slice(1);
/** How far an edge is blurred to each side before a smaller map is taken, and at most, in texels. */
const SOFT_TEXELS = 2.5;
const MOST_TEXELS = 8;
/** Nothing further from what casts a shadow than this (in the 3D code's units) takes it. */
const REACH = 400;
/** Renders a shadow map may go unused before it is let go: the preview, an export and thumbnails take turns. */
const KEEP_RENDERS = 8;

/** A part of something that casts a shadow or takes one, which is within its parts (`Extent[]`): a ball, or a point. */
export type Extent = { center: THREE.Vector3; radius: number };

/** How high a mesh reaches in the scene: the top of its box (a wet part mirrors at that height), or its highest bone. */
export const topOf = (mesh: THREE.Object3D): number => Math.max(-Infinity, ...meshExtents(mesh).map(({ center }) => center.y));

/** See-through (blended) materials cast no shadow, as glass or a painted shadow under a model should not. */
export function castsShadow(material: THREE.Material | THREE.Material[]): boolean {
	return (Array.isArray(material) ? material : [material]).some((m) => m.visible && (!m.transparent || m.alphaTest > 0));
}

const corners = (box: THREE.Box3, matrix: THREE.Matrix4): Extent[] =>
	[0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({
		center: new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyMatrix4(matrix), radius: 0,
	}));

/** Where a mesh is in the scene, its matrices up to date: the corners of its box, or, moved by a skeleton, its bones and what is around them. */
export function meshExtents(mesh: THREE.Object3D): Extent[] {
	if (!(mesh instanceof THREE.Mesh || mesh instanceof THREE.Line || mesh instanceof THREE.Points)) return [];
	if (mesh instanceof THREE.InstancedMesh || mesh instanceof THREE.BatchedMesh) {
		if (!mesh.boundingBox) mesh.computeBoundingBox();
		return mesh.boundingBox && !mesh.boundingBox.isEmpty() ? corners(mesh.boundingBox, mesh.matrixWorld) : [];
	}
	const geometry = mesh.geometry as THREE.BufferGeometry;
	if (!geometry.boundingBox) geometry.computeBoundingBox();
	const box = geometry.boundingBox;
	if (!box || box.isEmpty()) return [];
	if (!(mesh instanceof THREE.SkinnedMesh)) return corners(box, mesh.matrixWorld);
	const radius = box.getSize(new THREE.Vector3()).length() * mesh.matrixWorld.getMaxScaleOnAxis() * 0.2;
	return mesh.skeleton.bones.map((bone) => ({ center: new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld), radius }));
}

/** The size of a light's shadow map and how far its edge is blurred to each side, both in texels, for an edge `softness` wide where the map is `across` wide. */
export function softEdge(softness: number, across: number, sizes: readonly number[]): { size: number; radius: number } {
	const texels = (size: number) => (softness * size) / (2 * across);
	const size = sizes.find((size) => texels(size) <= SOFT_TEXELS) ?? sizes[sizes.length - 1];
	return { size, radius: Math.min(MOST_TEXELS, texels(size)) };
}

/** The next larger of a few widths, so a shadow does not shimmer while what casts it moves a little. */
const stepped = (width: number) => 2 ** (Math.ceil(Math.log2(Math.max(width, 1e-3)) * 4) / 4);

/** How far along `down` (away from a light) the shadow of a point lands on the ground. */
const toGround = (height: number, down: number) => (down < 0 ? Math.min(REACH, Math.max(0, height) / Math.max(-down, 1e-3)) : 0);

/** How a directional light sees what casts shadows: a box, turned as the light shines. */
export function directionalFit({ direction, casters, takers, groundY, softness }: {
	/** Toward the light. */
	direction: THREE.Vector3; casters: readonly Extent[][]; takers: readonly Extent[][]; groundY: number | null; softness: number;
}): { position: THREE.Vector3; half: number; far: number; size: number; radius: number } {
	const [x, y, z] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
	new THREE.Matrix4().lookAt(direction, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)).extractBasis(x, y, z);
	const box = new THREE.Box3();
	let deepest = Infinity;
	for (const { center, radius } of casters.flat()) {
		const at = new THREE.Vector3(center.dot(x), center.dot(y), center.dot(z));
		box.expandByPoint(at.clone().addScalar(radius)).expandByPoint(at.clone().addScalar(-radius));
		if (groundY !== null) deepest = Math.min(deepest, at.z - radius - toGround(center.y + radius - groundY, -direction.y));
	}
	for (const { center, radius } of takers.flat()) deepest = Math.min(deepest, center.dot(z) - radius);
	const half = stepped(Math.max(box.max.x - box.min.x, box.max.y - box.min.y) / 2 + softness);
	const { size, radius } = softEdge(softness, half * 2, MAP_SIZES);
	// In whole texels: an edge does not crawl along the texels while the box moves.
	const texel = (half * 2) / size;
	const whole = (value: number) => Math.round(value / texel) * texel;
	const near = box.max.z + half * 0.05;
	return {
		position: new THREE.Vector3().addScaledVector(x, whole((box.min.x + box.max.x) / 2)).addScaledVector(y, whole((box.min.y + box.max.y) / 2)).addScaledVector(z, near),
		half, far: near - Math.max(near - REACH, Math.min(deepest, box.min.z)) + half * 0.05, size, radius,
	};
}

/** How far a light in the scene sees, for the shadows it casts: from just before the nearest caster to the furthest it can fall on. */
export function lampFit({ from, along, casters, takers, groundY }: {
	from: THREE.Vector3;
	/** The way a spot light shines; null for a light that shines every way. */
	along: THREE.Vector3 | null; casters: readonly Extent[][]; takers: readonly Extent[][]; groundY: number | null;
}): { near: number; far: number; middle: number } | null {
	const depth = ({ center }: Extent) => (along ? center.clone().sub(from).dot(along) : center.distanceTo(from));
	/** How near the nearest of it is: a light beside a long wall, or in a room, is nearer to it than to its corners. */
	const nearestOf = (parts: readonly Extent[]) => {
		if (along) return Math.min(...parts.map((part) => depth(part) - part.radius));
		const box = new THREE.Box3();
		for (const { center, radius } of parts) box.expandByPoint(center.clone().addScalar(radius)).expandByPoint(center.clone().addScalar(-radius));
		return box.distanceToPoint(from);
	};
	let [nearest, last, furthest, sum, count] = [Infinity, 0, 0, 0, 0];
	for (const parts of casters) {
		if (parts.every((part) => depth(part) + part.radius <= 0)) continue;
		nearest = Math.min(nearest, nearestOf(parts));
		for (const part of parts) {
			const at = Math.max(0, depth(part));
			// Lower than the light: its shadow lands on the ground, further on.
			const height = from.y - part.center.y - part.radius;
			const down = groundY !== null && part.center.y < from.y ? Math.max(1, (from.y - groundY) / Math.max(height, 1e-3)) : 1;
			last = Math.max(last, at + part.radius);
			furthest = Math.max(furthest, (at + part.radius) * down);
			sum += at;
			count++;
		}
	}
	if (count === 0) return null;
	for (const taker of takers.flat()) furthest = Math.max(furthest, depth(taker) + taker.radius);
	// A point light measures along the side of its cube, at most √3 shorter than straight to it.
	const near = Math.max(0.02, (nearest * 0.9) / (along ? 1 : Math.sqrt(3)));
	return { near, far: Math.max(near * 2, Math.min(last + REACH, furthest * 1.05)), middle: Math.max(near, sum / count) };
}

type Lamp = THREE.DirectionalLight | THREE.PointLight | THREE.SpotLight;
const lamps = new Map<string, { lamp: Lamp; used: number }>();
let renders = 0;

const newLamp = (kind: SceneLight["kind"]): Lamp =>
	kind === "point" ? new THREE.PointLight() : kind === "spot" ? new THREE.SpotLight() : new THREE.DirectionalLight();

/** The `nth` light of a kind with a shadow map of this size, kept from the last render with the map. */
function keptLamp(kind: SceneLight["kind"], size: number, nth: number): Lamp {
	const key = `${kind}:${size}:${nth}`;
	let kept = lamps.get(key);
	if (!kept) {
		kept = { lamp: newLamp(kind), used: 0 };
		kept.lamp.shadow.mapSize.set(size, size);
		lamps.set(key, kept);
	}
	kept.used = renders;
	return kept.lamp;
}

/** Moves a light's offsets against shadows on itself: along the surface `texel` is wide, and in depth, as deep as `depth` says one unit is. */
function setOffsets(shadow: THREE.LightShadow, radius: number, texel: number, depth: number): void {
	shadow.radius = radius;
	shadow.normalBias = texel * (1.5 + radius);
	shadow.bias = -(0.0025 + texel) * depth;
}

/**
 * Adds the scene's lights. `casters` is what casts a shadow (each by its parts), `takers` what else shadows fall on. Answers
 * whether any light has shadows to draw (with `drawShadows`).
 */
export function addSpaceLights({ scene, lights: { lights, ambient }, casters, takers, groundY, unit }: {
	scene: THREE.Scene; lights: SceneLights; casters: readonly Extent[][]; takers: readonly Extent[][]; groundY: number | null;
	/** A canvas pixel in the scene's units. */
	unit: number;
}): boolean {
	renders++;
	let shadows = 0;
	const add = (light: THREE.Light) => {
		// Every render of the picture has all the lights, whatever of the scene it draws.
		light.layers.enableAll();
		scene.add(light);
	};
	for (const { color, strength } of ambient) add(new THREE.AmbientLight(color, strength));
	const at = ({ x, y, z }: SceneLight["from"]) => new THREE.Vector3(x * unit, -y * unit, z * unit);
	for (const { kind, color, strength, from, target, angle, edge, shadow } of lights) {
		const direction = new THREE.Vector3(...towardLight(from, target));
		const softness = (shadow?.softness ?? 0) * unit;
		const half = (angle * Math.PI) / 360;
		const casting = shadow && casters.length > 0 && shadows < MOST_SHADOWS;
		let lamp: Lamp | undefined;
		if (casting && kind === "directional") {
			const fit = directionalFit({ direction, casters, takers, groundY, softness });
			lamp = keptLamp(kind, fit.size, shadows);
			lamp.position.copy(fit.position);
			const camera = lamp.shadow.camera as THREE.OrthographicCamera;
			Object.assign(camera, { left: -fit.half, right: fit.half, top: fit.half, bottom: -fit.half, near: 0, far: fit.far });
			camera.updateProjectionMatrix();
			setOffsets(lamp.shadow, fit.radius, (fit.half * 2) / fit.size, 1 / fit.far);
		} else if (casting) {
			const fit = lampFit({ from: at(from), along: kind === "spot" ? direction.clone().negate() : null, casters, takers, groundY });
			if (fit) {
				const { near, far, middle } = fit;
				const across = 2 * middle * (kind === "spot" ? Math.tan(half) : 1);
				const { size, radius } = softEdge(softness, across, kind === "spot" ? MAP_SIZES : POINT_MAP_SIZES);
				lamp = keptLamp(kind, size, shadows);
				const camera = lamp.shadow.camera as THREE.PerspectiveCamera;
				Object.assign(camera, { near, far, fov: kind === "spot" ? half * 2 * THREE.MathUtils.RAD2DEG : 90 });
				camera.updateProjectionMatrix();
				// The further away, the less of the depth a unit is: as much as it is in the middle of what casts.
				setOffsets(lamp.shadow, radius, across / size, (near * far) / ((far - near) * middle * middle));
			}
		}
		const lit = lamp ?? newLamp(kind);
		lit.castShadow = lamp !== undefined;
		if (lamp && shadow) {
			shadows++;
			lamp.shadow.intensity = shadow.opacity;
		}
		lit.color.set(color);
		// A lamp is as strong at one canvas height as a directional light of the same strength.
		lit.intensity = kind === "directional" ? strength : strength * CANVAS_UNITS * CANVAS_UNITS;
		if (kind !== "directional") lit.position.copy(at(from));
		else if (!lamp) lit.position.copy(direction);
		if (lit instanceof THREE.SpotLight) {
			lit.angle = half;
			lit.penumbra = edge;
		}
		if (!(lit instanceof THREE.PointLight)) {
			lit.target.position.copy(lit.position).sub(direction);
			scene.add(lit.target);
		}
		add(lit);
	}
	for (const [key, { lamp, used }] of lamps) {
		if (renders - used < KEEP_RENDERS) continue;
		lamp.dispose();
		lamps.delete(key);
	}
	return shadows > 0;
}

/** Looks away from the scene: of that render, only the shadow maps are wanted. */
const away = new THREE.PerspectiveCamera(1, 1, 1, 2);
away.position.set(0, 1e6, 0);
away.lookAt(0, 2e6, 1);
away.updateMatrixWorld();

/** Draws the shadow maps: what is on `layer` and casts a shadow, seen from every light. The renders after it use them. */
export function drawShadows(renderer: THREE.WebGLRenderer, scene: THREE.Scene, layer: number): void {
	away.layers.set(layer);
	renderer.shadowMap.needsUpdate = true;
	renderer.render(scene, away);
}

/**
 * The shadow of something whose `alpha` is see-through in part: as many of every 4 × 4 texels are left out, in
 * an order in which each few beside each other are as see-through as all of them, so the blur evens them out.
 */
export const fadedShadow = (alpha: string) => `
	{
		vec2 texel = mod( floor( gl_FragCoord.xy ), 4.0 );
		vec2 pair = floor( texel * 0.5 );
		float order = fract( pair.x * 0.5 + pair.y * pair.y * 0.75 ) * 0.25 + fract( texel.x * 0.5 + texel.y * texel.y * 0.75 );
		if ( ${alpha} <= order + 0.03125 ) discard;
	}`;

const faded = new WeakMap<THREE.Material, THREE.MeshDepthMaterial[]>();

/** What a mesh of the `nth` fading model casts its shadow with. */
export function fadedCaster(material: THREE.Material, nth: number, opacity: number): THREE.MeshDepthMaterial {
	let made = faded.get(material);
	if (!made) {
		faded.set(material, (made = []));
		const own = made;
		material.addEventListener("dispose", () => { for (const depth of own) depth?.dispose(); });
	}
	const depth = (made[nth] ??= fadedDepth());
	depth.opacity = opacity;
	return depth;
}

function fadedDepth(): THREE.MeshDepthMaterial {
	const depth = new THREE.MeshDepthMaterial();
	depth.onBeforeCompile = (shader) => {
		if (!shader.fragmentShader.includes("#include <alphahash_fragment>")) throw new Error("faded shadow: three.js shader has no #include <alphahash_fragment>");
		shader.fragmentShader = shader.fragmentShader.replace("#include <alphahash_fragment>", fadedShadow("opacity"));
	};
	depth.customProgramCacheKey = () => "bopcut-faded-shadow";
	return depth;
}

/** The ground fades out over this outer part of its size. */
const GROUND = {
	vertex: ["#include <begin_vertex>", "#include <begin_vertex>\n\tvGround = position.xz;"],
	fragment: ["#include <color_fragment>", `#include <color_fragment>
	diffuseColor.a *= 1.0 - smoothstep( 0.5, 1.0, length( vGround ) );
	#ifdef GROUND_SOLID
		if ( diffuseColor.a < 0.996 ) discard;
	#else
		if ( diffuseColor.a <= 0.0 || diffuseColor.a >= 0.996 ) discard;
	#endif`],
} as const;

/** `wet`: a ground that mirrors what stands on it (mirror.ts), `masked`: wet where a picture says. */
function groundMaterial(solid: boolean, wet?: WetUniforms, masked = false): THREE.MeshStandardMaterial {
	const material = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, transparent: !solid, depthWrite: solid });
	if (solid) material.defines = { ...material.defines, GROUND_SOLID: "" };
	if (masked) material.defines = { ...material.defines, WET_MASK: "" };
	material.onBeforeCompile = (shader) => {
		for (const [source, chunk] of [[shader.vertexShader, GROUND.vertex[0]], [shader.fragmentShader, GROUND.fragment[0]]]) {
			if (!source.includes(chunk)) throw new Error(`ground: three.js shader has no ${chunk}`);
		}
		shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vGround;").replace(...GROUND.vertex);
		shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec2 vGround;").replace(...GROUND.fragment);
		if (wet) wetShader(shader, wet);
	};
	material.customProgramCacheKey = () => `bopcut-ground-${solid}${wet ? (masked ? "-masked" : "-wet") : ""}`;
	return material;
}

type Surface = THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
type Ground = {
	shadow: THREE.Mesh<THREE.PlaneGeometry, THREE.ShadowMaterial>;
	solid: Surface;
	soft: Surface;
};
type WetGround = { solid: Surface; soft: Surface; uniforms: WetUniforms[] };
let kept: Ground | undefined;
/** The wet ground, and the one that is wet where a picture says: made when a scene first has one. */
const keptWet: { plain?: WetGround; masked?: WetGround } = {};

function theWetGround(masked: boolean): WetGround {
	const which = masked ? "masked" : "plain";
	const made = keptWet[which];
	if (made) return made;
	const { geometry } = theGround().solid;
	const uniforms = [wetUniforms(), wetUniforms()];
	const ground = { solid: new THREE.Mesh(geometry, groundMaterial(true, uniforms[0], masked)), soft: new THREE.Mesh(geometry, groundMaterial(false, uniforms[1], masked)), uniforms };
	ground.solid.receiveShadow = ground.soft.receiveShadow = true;
	return (keptWet[which] = ground);
}

function theGround(): Ground {
	if (kept) return kept;
	const plane = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
	const ground = {
		shadow: new THREE.Mesh(plane, new THREE.ShadowMaterial({ opacity: 1, depthWrite: false })),
		solid: new THREE.Mesh(plane, groundMaterial(true)), soft: new THREE.Mesh(plane, groundMaterial(false)),
	};
	for (const mesh of Object.values(ground)) mesh.receiveShadow = true;
	return (kept = ground);
}

/**
 * The scene's ground: what of it is drawn with the solid things, and what is blended first of the see-through ones.
 * `wet`: what a wet ground's materials are told, for whoever draws its mirror picture (see mirror.ts).
 */
export function spaceGround({ at, show, color, shadowColor, size, opacity, wet }: SceneGround, unit: number): { solid?: THREE.Mesh; soft?: THREE.Mesh; wet?: WetUniforms[] } {
	const ground = theGround();
	const wetGround = show === "color" && wet ? theWetGround(wet.mask?.pixels !== undefined) : undefined;
	for (const uniforms of wetGround?.uniforms ?? []) {
		setWet(uniforms, { ...wet!, puddleSize: wet!.puddleSize * unit });
		uniforms.wetMask.value = wet!.mask?.pixels ? maskTexture(wet!.mask.pixels) : null;
		uniforms.wetArea.value.set(at.x * unit, at.z * unit, 1 / (2 * size * unit), 0);
	}
	const meshes = show === "shadow" ? { soft: ground.shadow } : { solid: (wetGround ?? ground).solid, soft: (wetGround ?? ground).soft };
	for (const { material, position, scale } of Object.values(meshes)) {
		position.set(at.x * unit, -at.y * unit, at.z * unit);
		// A ground that shows only shadows has no edge.
		scale.setScalar(show === "shadow" ? REACH * 4 : size * unit);
		material.color.set(show === "shadow" ? shadowColor : color);
		material.opacity = opacity;
	}
	return { ...meshes, ...(wetGround && { wet: wetGround.uniforms }) };
}

/** Lets go of the shadow maps and the ground (for a closed project or new graphics). */
export function releaseSpaceLights(): void {
	for (const { lamp } of lamps.values()) lamp.dispose();
	lamps.clear();
	if (!kept) return;
	kept.shadow.geometry.dispose();
	for (const { material } of Object.values(kept)) material.dispose();
	for (const wet of [keptWet.plain, keptWet.masked]) for (const mesh of wet ? [wet.solid, wet.soft] : []) mesh.material.dispose();
	keptWet.plain = keptWet.masked = undefined;
	kept = undefined;
}
