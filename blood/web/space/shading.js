// `modelShading`: a model in one flat colour for each face, or as a cartoon. Both are worked out in sRGB as the values
// are written, without anything physical:
//
//   flat     light = diffuse × max(0, n·l)
//            colour = own × (ambient × ambient colour + light × light colour) × gain + tint × (1 − ambient − light) × tint amount
//            n is that of the face, so a round shape shows its faces
//   cartoon  steps bands: level = the sum over k = 1 … steps − 1 of smoothstep(k/steps ± softness/2/steps, n·l), over steps − 1
//            colour = own × mix(shade, light colour, level) + highlight × spot × light colour
//            n follows the surface; the spot is where the light is seen in it, with a hard edge
//
// A surface whose extras say `"flatLight": false` keeps its own.

import * as THREE from "three";

const FLAT = {
	vertex: ["varying vec3 vPlace;", "vPlace = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;", "vPlace = ( modelMatrix * instanceMatrix * vec4( transformed, 1.0 ) ).xyz;"],
	fragment: `
	{
		vec3 n = normalize( cross( dFdx( vPlace ), dFdy( vPlace ) ) );
		if ( dot( n, cameraPosition - vPlace ) < 0.0 ) n = - n;
		float lit = flatDiffuse * max( 0.0, dot( n, lightWay ) );
		vec3 own = sRGBTransferOETF( vec4( diffuseColor.rgb, 1.0 ) ).rgb;
		vec3 now = own * ( flatAmbient * ambientColor + lit * lightTint ) * flatGain + flatTint * ( 1.0 - flatAmbient - lit ) * flatTintAmount;
		diffuseColor.rgb = sRGBTransferEOTF( vec4( clamp( now, 0.0, 1.0 ), 1.0 ) ).rgb;
	}`,
	declared: "varying vec3 vPlace;\nuniform vec3 lightWay, lightTint, ambientColor, flatTint;\nuniform float flatAmbient, flatDiffuse, flatGain, flatTintAmount;",
};
const TOON = {
	fragment: `
	{
		vec3 n = normalize( vBends );
		#ifdef DOUBLE_SIDED
			n *= gl_FrontFacing ? 1.0 : - 1.0;
		#endif
		vec3 l = normalize( ( viewMatrix * vec4( lightWay, 0.0 ) ).xyz );
		float facing = max( 0.0, dot( n, l ) ), level = 0.0;
		for ( int k = 1; k < 5; k ++ ) {
			if ( float( k ) >= toonSteps ) break;
			float edge = float( k ) / toonSteps;
			level += smoothstep( edge - toonSoft, edge + toonSoft, facing );
		}
		level /= max( 1.0, toonSteps - 1.0 );
		vec3 between = normalize( l + normalize( vToEye ) );
		float spot = smoothstep( 0.5 - toonSoft, 0.5 + toonSoft, pow( max( 0.0, dot( n, between ) ), 32.0 ) );
		vec3 own = sRGBTransferOETF( vec4( diffuseColor.rgb, 1.0 ) ).rgb;
		vec3 now = own * mix( toonShade, lightTint, level ) + spot * toonHighlight * lightTint;
		diffuseColor.rgb = sRGBTransferEOTF( vec4( clamp( now, 0.0, 1.0 ), 1.0 ) ).rgb;
	}`,
	declared: "varying vec3 vBends, vToEye;\nuniform vec3 lightWay, lightTint, toonShade;\nuniform float toonSteps, toonSoft, toonHighlight;",
};

/** Puts something in place of a line of three.js's shader, and fails when that line is not there any more. */
export function put(source, line, text) {
	if (!source.includes(line)) throw Error(`three.js has no "${line}" here any more`);
	return source.replace(line, () => text);
}

function flatShader(shader) {
	const [declared, plain, copies] = FLAT.vertex;
	shader.vertexShader = put(shader.vertexShader, "#include <common>", `#include <common>\n${declared}`);
	shader.vertexShader = put(shader.vertexShader, "#include <project_vertex>", `#include <project_vertex>\n#ifdef USE_INSTANCING\n${copies}\n#else\n${plain}\n#endif`);
	shader.fragmentShader = put(shader.fragmentShader, "#include <common>", `#include <common>\n${FLAT.declared}`);
	shader.fragmentShader = put(shader.fragmentShader, "#include <color_fragment>", `#include <color_fragment>${FLAT.fragment}`);
}

function toonShader(shader) {
	shader.vertexShader = put(shader.vertexShader, "#include <common>", "#include <common>\nvarying vec3 vBends, vToEye;");
	// The plain material works out which way a surface faces only for some models: here it always has to.
	shader.vertexShader = put(shader.vertexShader, "#include <begin_vertex>", `#if ! defined( USE_ENVMAP ) && ! defined( USE_SKINNING )
		#include <beginnormal_vertex>
		#include <morphnormal_vertex>
		#include <defaultnormal_vertex>
	#endif
	vBends = transformedNormal;
	#include <begin_vertex>`);
	shader.vertexShader = put(shader.vertexShader, "#include <project_vertex>", "#include <project_vertex>\nvToEye = - mvPosition.xyz;");
	shader.fragmentShader = put(shader.fragmentShader, "#include <common>", `#include <common>\n${TOON.declared}`);
	shader.fragmentShader = put(shader.fragmentShader, "#include <color_fragment>", `#include <color_fragment>${TOON.fragment}`);
}

/** The parts of a colour as written, 0 to 1. */
const partsOf = (color) => new THREE.Vector3(...[1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16) / 255));

const KINDS = {
	flat: {
		shader: flatShader,
		uniforms: ({ flat, light, ambient }) => ({ lightTint: partsOf(light.color).multiplyScalar(light.share ?? 1), ambientColor: ambient.parts ? new THREE.Vector3(...ambient.parts) : partsOf(ambient.color), flatTint: partsOf(flat.tint), flatAmbient: flat.ambient, flatDiffuse: flat.diffuse, flatGain: flat.gain, flatTintAmount: flat.tintAmount }),
	},
	toon: {
		shader: toonShader,
		uniforms: ({ toon, light, ambient }) => {
			const [shade, tint, share] = [partsOf(toon.shade), partsOf(light.color), light.share ?? 1];
			// In a space the dark side is as bright as the even light there, and a light weaker than the usual one leaves the
			// bright side nearer to it.
			if (ambient.parts) shade.multiply(new THREE.Vector3(...ambient.parts));
			if (light.share !== undefined) tint.multiplyScalar(Math.max(1, share)).lerp(shade, 1 - Math.min(1, share));
			// Never quite hard: the step has to stay a step the card can work out.
			return { lightTint: tint, toonShade: shade, toonSteps: toon.steps, toonSoft: Math.max(1e-4, (toon.softness * 0.5) / toon.steps), toonHighlight: toon.highlight * Math.min(1, share) };
		},
	},
};

/** What was made for a model: the material each mesh had, and of each kind the values and the copies. */
const made = new WeakMap();

/**
 * Puts a model on the shading of its settings, or back on its own materials. In a space the light has a `share`, how
 * strong it is next to the usual one, and the even light its `parts`, red, green and blue as numbers.
 */
export function applyShading(root, settings) {
	const kind = KINDS[settings.shading];
	if (!kind) return ownMaterials(root);
	if (!made.has(root)) made.set(root, { own: new Map(), of: {} });
	const { own, of } = made.get(root);
	const { uniforms, copies } = (of[settings.shading] ??= { uniforms: {}, copies: new Map() });
	const values = { lightWay: new THREE.Vector3(...settings.light.from).normalize(), ...kind.uniforms(settings) };
	for (const name in values) (uniforms[name] ??= { value: null }).value = values[name];
	const copyOf = (material) => {
		if (material.userData?.flatLight === false) return material;
		if (!copies.has(material)) copies.set(material, copy(material, settings.shading, kind.shader, uniforms));
		return copies.get(material);
	};
	root.traverse((mesh) => {
		if (!mesh.isMesh) return;
		if (!own.has(mesh)) own.set(mesh, mesh.material);
		if (settings.shading === "toon" && !mesh.geometry.getAttribute("normal")) mesh.geometry.computeVertexNormals();
		const material = own.get(mesh);
		mesh.material = Array.isArray(material) ? material.map(copyOf) : copyOf(material);
	});
}

/** A copy of a material that takes no light of three.js, with its colour, picture and how it is seen through. */
function copy(material, name, change, uniforms) {
	const { color, map = null, vertexColors = false, transparent, opacity, side, alphaTest, depthWrite, depthTest } = material;
	const plain = new THREE.MeshBasicMaterial({ color: color?.clone() ?? 0xffffff, map, vertexColors, transparent, opacity, side, alphaTest, depthWrite, depthTest, toneMapped: false });
	plain.onBeforeCompile = (shader) => {
		Object.assign(shader.uniforms, uniforms);
		change(shader);
	};
	plain.customProgramCacheKey = () => `space-${name}`;
	return plain;
}

/** Puts a model back on its own materials. What was made for it is kept. */
export function ownMaterials(root) {
	for (const [mesh, material] of made.get(root)?.own ?? []) mesh.material = material;
}

/** Puts a model back on its own materials and answers the copies, which go with it. */
export function releaseShading(root) {
	ownMaterials(root);
	const copies = Object.values(made.get(root)?.of ?? {}).flatMap((each) => [...each.copies].filter(([from, to]) => from !== to).map(([, to]) => to));
	made.delete(root);
	return copies;
}
