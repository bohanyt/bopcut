// The flat things of a space: a picture on a plane that stands in it. Or, for a model that had to be drawn by itself to
// fade it or to put effects on it, its picture over the whole view, as deep as that model is.
//
// A card is drawn twice. Its solid points go with the models, with their depth, so that cards and models that cross cut
// into each other. What is see-through (soft edges, shadows, a fade) is blended after that.

import * as THREE from "three";
import { fadedShadow } from "./lamps.js";

/** From this much opacity on a point is solid. */
const SOLID = 0.996;
/** From this much on it counts for how far away things are, for the blur of a lens: else the soft edge of a letter would be as far away as what is behind it, and be blurred off. */
const NEAR = 0.5;
/** Drawings a card may go unused before it is let go of. */
const KEEP = 8;

const VERTEX = `
varying vec2 vUv;
#ifdef SHADED
	#include <common>
	#include <shadowmap_pars_vertex>
	varying vec3 vFacing;
	varying vec3 vCardView;
#endif
void main() {
	vUv = uv;
	#ifdef SHADED
		vec4 worldPosition = modelMatrix * vec4( position, 1.0 );
		vec4 mvPosition = viewMatrix * worldPosition;
		vec3 transformedNormal = normalize( normalMatrix * normal );
		// A card has two sides: the one that is seen.
		if ( dot( transformedNormal, mvPosition.xyz ) > 0.0 ) transformedNormal = - transformedNormal;
		vFacing = transformedNormal;
		vCardView = mvPosition.xyz;
		#include <shadowmap_vertex>
	#endif
	#ifdef SCREEN
		gl_Position = vec4( position.xy * 2.0, 0.0, 1.0 );
	#else
		gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
	#endif
}`;

/** How much light is left where shadows fall on the side of a card that is seen, 0 to 1. */
const SHADE = `
#include <common>
#include <bsdfs>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
varying vec3 vFacing;
varying vec3 vCardView;
float shade() {
	float light = 1.0;
	#ifdef USE_SHADOWMAP
		#if NUM_DIR_LIGHT_SHADOWS > 0
			DirectionalLightShadow sun;
			#pragma unroll_loop_start
			for ( int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i ++ ) {
				sun = directionalLightShadows[ i ];
				light *= max( step( dot( vFacing, directionalLights[ i ].direction ), 0.0 ), getShadow( directionalShadowMap[ i ], sun.shadowMapSize, sun.shadowIntensity, sun.shadowBias, sun.shadowRadius, vDirectionalShadowCoord[ i ] ) );
			}
			#pragma unroll_loop_end
		#endif
		#if NUM_SPOT_LIGHT_SHADOWS > 0
			SpotLightShadow spot;
			#pragma unroll_loop_start
			for ( int i = 0; i < NUM_SPOT_LIGHT_SHADOWS; i ++ ) {
				spot = spotLightShadows[ i ];
				light *= max( step( dot( vFacing, spotLights[ i ].position - vCardView ), 0.0 ), getShadow( spotShadowMap[ i ], spot.shadowMapSize, spot.shadowIntensity, spot.shadowBias, spot.shadowRadius, vSpotLightCoord[ i ] ) );
			}
			#pragma unroll_loop_end
		#endif
		#if NUM_POINT_LIGHT_SHADOWS > 0
			PointLightShadow lamp;
			#pragma unroll_loop_start
			for ( int i = 0; i < NUM_POINT_LIGHT_SHADOWS; i ++ ) {
				lamp = pointLightShadows[ i ];
				light *= max( step( dot( vFacing, pointLights[ i ].position - vCardView ), 0.0 ), getPointShadow( pointShadowMap[ i ], lamp.shadowMapSize, lamp.shadowIntensity, lamp.shadowBias, lamp.shadowRadius, vPointShadowCoord[ i ], lamp.shadowCameraNear, lamp.shadowCameraFar ) );
			}
			#pragma unroll_loop_end
		#endif
	#endif
	return light;
}`;

const FRAGMENT = `
uniform sampler2D picture;
uniform vec4 part;
uniform float opacity;
uniform sampler2D depthPicture;
uniform float restDepth;
uniform float asLight;
uniform float solidFrom;
varying vec2 vUv;
#ifdef SHADED
	${SHADE}
#endif
void main() {
	vec2 from = part.xy + vUv * part.zw;
	#ifdef SCREEN
		if ( any( lessThan( from, vec2( 0.0 ) ) ) || any( greaterThan( from, vec2( 1.0 ) ) ) ) discard;
	#endif
	vec4 color = texture2D( picture, from ) * opacity;
	#ifdef CASTER
		${fadedShadow("color.a")}
	#elif defined( SOLID )
		if ( color.a < solidFrom ) discard;
	#elif defined( BLENDED )
		if ( color.a <= 0.0 ) discard;
	#else
		if ( color.a <= 0.0 || color.a >= ${SOLID} ) discard;
	#endif
	#ifdef SHADED
		color.rgb *= shade();
	#endif
	if ( asLight > 0.5 && color.a > 0.0 ) {
		vec3 shown = color.rgb / color.a;
		color.rgb = mix( shown / 12.92, pow( ( shown + 0.055 ) / 1.055, vec3( 2.4 ) ), step( 0.04045, shown ) ) * color.a;
	}
	gl_FragColor = color;
	#ifdef SCREEN
		// As deep as the model at this point; its edge as the point beside it, and past that (a glow) as its middle.
		ivec2 at = ivec2( gl_FragCoord.xy );
		float depth = texelFetch( depthPicture, at, 0 ).r;
		if ( depth >= 1.0 ) {
			for ( int x = - 1; x <= 1; x ++ ) for ( int y = - 1; y <= 1; y ++ ) depth = min( depth, texelFetch( depthPicture, at + ivec2( x, y ), 0 ).r );
		}
		gl_FragDepth = depth < 1.0 ? depth : restDepth;
	#endif
}`;

/** How colours that are multiplied by their opacity go over others, and how solid the result is. */
const BLENDING = {
	normal: [THREE.OneFactor, THREE.OneMinusSrcAlphaFactor, THREE.OneFactor, THREE.OneMinusSrcAlphaFactor],
	"plus-lighter": [THREE.OneFactor, THREE.OneFactor, THREE.OneFactor, THREE.OneFactor],
	screen: [THREE.OneFactor, THREE.OneMinusSrcColorFactor, THREE.OneFactor, THREE.OneMinusSrcAlphaFactor],
	// Over nothing it shows nothing: only what is behind it in the space gets darker.
	multiply: [THREE.DstColorFactor, THREE.OneMinusSrcAlphaFactor, THREE.ZeroFactor, THREE.OneFactor],
};

/** `{ data, width, height }` or a canvas as a texture whose colours are used as they are. */
function textureOf(image, hasSmaller, anisotropy) {
	const texture = image.data ? new THREE.DataTexture(image.data, image.width, image.height) : new THREE.CanvasTexture(image);
	texture.colorSpace = THREE.NoColorSpace;
	// Bytes come multiplied already.
	texture.premultiplyAlpha = !image.data;
	texture.flipY = true;
	texture.magFilter = THREE.LinearFilter;
	texture.minFilter = hasSmaller ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
	texture.generateMipmaps = hasSmaller;
	texture.anisotropy = hasSmaller ? anisotropy : 1;
	texture.needsUpdate = true;
	return texture;
}

export class Cards {
	#all = new Map();
	#plane = new THREE.PlaneGeometry(1, 1);
	#drawings = 0;
	#longer = 0;
	#takes = true;
	/** Of each kind the materials of the card that went last: with them the programs go, and the next one of its kind needs these. */
	#spare = new Map();
	/** 1 while they are drawn into a picture that holds light, not colours: what a wet floor mirrors. */
	#asLight = { value: 0 };
	#solidFrom = { value: SOLID };

	set areLight(is) {
		this.#asLight.value = is ? 1 : 0;
	}

	/**
	 * A drawing begins. What it uses stays for so many drawings `longer`: one of a space that shows soon.
	 * Without `takes` nothing is drawn: then a card gets no new picture, which has to go to the card in the same moment.
	 */
	begin(longer = 0, takes = true) {
		// An unseen drawing makes nothing of what shows older.
		if (!longer) this.#drawings++;
		this.#longer = longer;
		this.#takes = takes;
	}

	#material(uniforms, defines) {
		const made = new THREE.ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT, defines, side: THREE.DoubleSide, lights: "SHADED" in defines });
		made.toneMapped = false;
		return made;
	}

	/**
	 * The card named `name` with a picture on it: `take()` answers its image, a canvas or `{ data, width, height }`, and is
	 * asked only for another `version` than the card has. `part` when only a part of it shows: x, y, width and height as
	 * shares, from the bottom left. `order` settles which of two in one plane is in front: the higher one. `isScreen`:
	 * it covers the view instead of standing in the space. `isShaded`: shadows fall on it.
	 */
	card(name, { take, version, part = null }, { opacity, blend, order, isScreen = false, anisotropy = 1, isShaded = false }) {
		// A card that changes its kind is another one.
		const kind = `${isScreen}|${blend === "normal"}|${isShaded}`;
		const key = `${name}|${kind}`;
		let card = this.#all.get(key);
		if (!card) {
			const uniforms = {
				...(isShaded && THREE.UniformsUtils.clone(THREE.UniformsLib.lights)),
				picture: { value: null },
				part: { value: new THREE.Vector4(0, 0, 1, 1) },
				opacity: { value: 1 },
				depthPicture: { value: null },
				restDepth: { value: 1 },
				asLight: this.#asLight,
				solidFrom: this.#solidFrom,
			};
			const shape = isScreen ? { SCREEN: "" } : {};
			const defines = { ...shape, ...(isShaded && { SHADED: "" }) };
			const solid = new THREE.Mesh(this.#plane, this.#material(uniforms, { ...defines, SOLID: "" }));
			solid.material.blending = THREE.NoBlending;
			const soft = new THREE.Mesh(this.#plane, this.#material(uniforms, { ...defines, ...(blend !== "normal" && { BLENDED: "" }) }));
			Object.assign(soft.material, { transparent: true, depthWrite: false, blending: THREE.CustomBlending });
			// Casts the shadow, in the shape of the picture; it is not drawn itself.
			const caster = new THREE.Mesh(this.#plane, this.#material(uniforms, { ...shape, CASTER: "" }));
			caster.customDepthMaterial = caster.customDistanceMaterial = caster.material;
			caster.castShadow = true;
			caster.visible = false;
			for (const mesh of [solid, soft]) {
				mesh.receiveShadow = isShaded;
				mesh.frustumCulled = !isScreen;
			}
			card = { holder: new THREE.Group().add(solid, soft, caster), solid, soft, caster, uniforms, version: null, shape: "", depth: null, used: 0, kind };
			this.#all.set(key, card);
		}
		card.used = this.#drawings + this.#longer;
		const { uniforms } = card;
		if (card.version !== version && this.#takes) {
			const image = take();
			const before = uniforms.picture.value;
			const shape = `${image.width} ${image.height} ${Boolean(image.data)}`;
			// One of another size, or bytes in place of a canvas, is a new texture on the card.
			if (before && card.shape === shape) {
				before.image = image;
				before.needsUpdate = true;
			} else {
				before?.dispose();
				uniforms.picture.value = textureOf(image, !isScreen, anisotropy);
			}
			card.shape = shape;
			card.version = version;
		}
		uniforms.part.value.set(...(part ?? [0, 0, 1, 1]));
		uniforms.opacity.value = opacity;
		// One that blends in another way, or fades, has no solid points.
		card.solid.visible = blend === "normal" && opacity >= SOLID;
		const { material } = card.soft;
		[material.blendSrc, material.blendDst, material.blendSrcAlpha, material.blendDstAlpha] = BLENDING[blend];
		for (const each of [card.solid.material, material]) Object.assign(each, { polygonOffset: !isScreen && order > 0, polygonOffsetFactor: -0.02 * order, polygonOffsetUnits: -4 * order });
		return card;
	}

	/** Runs `draw`, which draws the solid points for how far away they are. */
	forDepth(draw) {
		this.#solidFrom.value = NEAR;
		try {
			draw();
		} finally {
			this.#solidFrom.value = SOLID;
		}
	}

	/** What the depth of a model that is drawn by itself goes into, for the card that shows it. */
	depthOf(card, width, height) {
		if (card.depth && (card.depth.width !== width || card.depth.height !== height)) {
			card.depth.depthTexture.dispose();
			card.depth.dispose();
			card.depth = null;
		}
		card.depth ??= new THREE.WebGLRenderTarget(width, height, { depthTexture: new THREE.DepthTexture(width, height) });
		card.uniforms.depthPicture.value = card.depth.depthTexture;
		return card.depth;
	}

	#release({ uniforms, depth, solid, soft, caster, kind }) {
		uniforms.picture.value?.dispose();
		depth?.depthTexture.dispose();
		depth?.dispose();
		uniforms.picture.value = uniforms.depthPicture.value = null;
		for (const material of this.#spare.get(kind) ?? []) material.dispose();
		this.#spare.set(kind, [solid, soft, caster].map(({ material }) => material));
	}

	/** Lets go of the cards that no drawing showed lately. After an unseen one each card asks for its picture again: not all of them were drawn with it. */
	end() {
		if (this.#longer) for (const card of this.#all.values()) if (card.used === this.#drawings + this.#longer) card.version = null;
		for (const [key, card] of this.#all)
			if (this.#drawings - card.used >= KEEP) {
				this.#release(card);
				this.#all.delete(key);
			}
	}

	/** Lets go of the cards that only a space to come has used. */
	letGoSoon() {
		for (const [key, card] of this.#all)
			if (card.used > this.#drawings) {
				this.#release(card);
				this.#all.delete(key);
			}
	}

	close() {
		for (const card of this.#all.values()) this.#release(card);
		this.#all.clear();
		for (const material of [...this.#spare.values()].flat()) material.dispose();
		this.#spare.clear();
		this.#plane.dispose();
	}
}
