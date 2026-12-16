// The flat cards of a 3D scene on the GPU: a picture on a plane in the scene, or (for a 3D model that had to
// be drawn on its own first, to fade it or put effects on it) over the whole picture, as deep as that model.
// A card is drawn twice. Its solid pixels go with the models, with depth, so cards and models that cross cut
// into each other; its see-through ones (soft edges, shadows, a fade) are blended after that.
import * as THREE from "three";

/** What a card shows. Its colors are used as they are: a card takes no light. */
export type SpacePicture = {
	/** Its texture is kept under this name from frame to frame. */
	id: string;
	/** Another value stands for other pixels. */
	version: string;
	canvas: OffscreenCanvas;
	/** With it, `canvas` is the picture over black and this one over white: how see-through it is, is worked out from both. */
	overWhite?: OffscreenCanvas;
};

/** How a card's colors go over what is behind it; any other blend mode is drawn as `normal`. */
export type SpaceBlend = "normal" | "plus-lighter" | "screen" | "multiply";

/** From this much alpha on a pixel is solid. */
const SOLID_ALPHA = 0.996;

type Uniforms = {
	picture: { value: THREE.Texture | null };
	overWhite: { value: THREE.Texture | null };
	opacity: { value: number };
	depthPicture: { value: THREE.Texture | null };
	restDepth: { value: number };
};

export type SpaceCard3d = {
	/** Holds both meshes: place and turn this. */
	holder: THREE.Group;
	solid: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
	soft: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
	uniforms: Uniforms;
	/** For a model drawn on its own: what its depth is read from. */
	depth?: THREE.WebGLRenderTarget;
	version: string;
	used: number;
};

const cards = new Map<string, SpaceCard3d>();
let plane: THREE.PlaneGeometry | undefined;
let renders = 0;
/** Renders a card may go unused before it is let go: the preview, an export and thumbnails take turns. */
const KEEP_RENDERS = 8;

const VERTEX = `
varying vec2 vUv;
void main() {
	vUv = uv;
	#ifdef SCREEN
		gl_Position = vec4( position.xy * 2.0, 0.0, 1.0 );
	#else
		gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
	#endif
}`;

const FRAGMENT = `
uniform sampler2D picture;
uniform sampler2D overWhite;
uniform float opacity;
uniform sampler2D depthPicture;
uniform float restDepth;
varying vec2 vUv;
void main() {
	vec4 color = texture2D( picture, vUv );
	#ifdef MATTE
		vec3 difference = texture2D( overWhite, vUv ).rgb - color.rgb;
		color.a = clamp( 1.0 - ( difference.r + difference.g + difference.b ) / 3.0, 0.0, 1.0 );
		color.rgb = min( color.rgb, vec3( color.a ) );
	#endif
	color *= opacity;
	#ifdef SOLID
		if ( color.a < ${SOLID_ALPHA} ) discard;
	#elif defined( BLENDED )
		if ( color.a <= 0.0 ) discard;
	#else
		if ( color.a <= 0.0 || color.a >= ${SOLID_ALPHA} ) discard;
	#endif
	gl_FragColor = color;
	#ifdef SCREEN
		// As deep as the model at this pixel; its edge as the pixel beside it, and past it (a glow) as its middle.
		ivec2 at = ivec2( gl_FragCoord.xy );
		float depth = texelFetch( depthPicture, at, 0 ).r;
		if ( depth >= 1.0 ) {
			for ( int x = - 1; x <= 1; x ++ ) for ( int y = - 1; y <= 1; y ++ ) depth = min( depth, texelFetch( depthPicture, at + ivec2( x, y ), 0 ).r );
		}
		gl_FragDepth = depth < 1.0 ? depth : restDepth;
	#endif
}`;

function material(uniforms: Uniforms, defines: Record<string, string>): THREE.ShaderMaterial {
	const made = new THREE.ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT, defines, side: THREE.DoubleSide });
	made.toneMapped = false;
	return made;
}

/** The blending of premultiplied colors for each mode, and of how solid the result is. */
const BLENDING: Record<SpaceBlend, { src: THREE.BlendingSrcFactor; dst: THREE.BlendingDstFactor; srcAlpha: THREE.BlendingSrcFactor; dstAlpha: THREE.BlendingDstFactor }> = {
	normal: { src: THREE.OneFactor, dst: THREE.OneMinusSrcAlphaFactor, srcAlpha: THREE.OneFactor, dstAlpha: THREE.OneMinusSrcAlphaFactor },
	"plus-lighter": { src: THREE.OneFactor, dst: THREE.OneFactor, srcAlpha: THREE.OneFactor, dstAlpha: THREE.OneFactor },
	screen: { src: THREE.OneFactor, dst: THREE.OneMinusSrcColorFactor, srcAlpha: THREE.OneFactor, dstAlpha: THREE.OneMinusSrcAlphaFactor },
	// Over nothing it shows nothing: only what is behind it in the scene gets darker.
	multiply: { src: THREE.DstColorFactor, dst: THREE.OneMinusSrcAlphaFactor, srcAlpha: THREE.ZeroFactor, dstAlpha: THREE.OneFactor },
};

function texture(mipmaps: boolean, anisotropy: number): THREE.CanvasTexture<OffscreenCanvas> {
	const made = new THREE.CanvasTexture(new OffscreenCanvas(1, 1));
	// Drawn as stored, and premultiplied, as the pictures are blended.
	made.colorSpace = THREE.NoColorSpace;
	made.premultiplyAlpha = true;
	made.magFilter = THREE.LinearFilter;
	made.minFilter = mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
	made.generateMipmaps = mipmaps;
	made.anisotropy = mipmaps ? anisotropy : 1;
	return made;
}

function setCanvas(target: THREE.Texture, canvas: OffscreenCanvas): void {
	const before = target.image as OffscreenCanvas;
	// A texture of another size is a new one on the GPU.
	if (before.width !== canvas.width || before.height !== canvas.height) target.dispose();
	target.image = canvas;
	target.needsUpdate = true;
}

/** Begins a render: cards not asked for in the last ones are let go when it ends (`endCards`). */
export function beginCards(): void {
	renders++;
}

/**
 * The card that shows `picture`, kept from the last render when there is one. With `screen` it covers the
 * whole picture instead of standing in the scene.
 */
export function spaceCard({ picture, opacity, blend, order, screen = false, anisotropy = 1 }: {
	picture: SpacePicture; opacity: number; blend: SpaceBlend;
	/** Its place among the cards from the bottom track up: it settles which of two in the same plane is in front. */
	order: number;
	screen?: boolean; anisotropy?: number;
}): SpaceCard3d {
	const matte = picture.overWhite !== undefined;
	// A card that changes kind is another one.
	const key = `${picture.id}|${screen ? "screen" : "plane"}|${matte ? "matte" : "straight"}|${blend === "normal" ? "normal" : "blended"}`;
	let card = cards.get(key);
	if (!card) {
		plane ??= new THREE.PlaneGeometry(1, 1);
		const uniforms: Uniforms = {
			picture: { value: texture(!screen, anisotropy) }, overWhite: { value: matte ? texture(!screen, anisotropy) : null },
			opacity: { value: 1 }, depthPicture: { value: null }, restDepth: { value: 1 },
		};
		const defines = { ...(screen && { SCREEN: "" }), ...(matte && { MATTE: "" }) };
		const solid = new THREE.Mesh(plane, material(uniforms, { ...defines, SOLID: "" }));
		solid.material.blending = THREE.NoBlending;
		const soft = new THREE.Mesh(plane, material(uniforms, { ...defines, ...(blend !== "normal" && { BLENDED: "" }) }));
		soft.material.transparent = true;
		soft.material.depthWrite = false;
		soft.material.blending = THREE.CustomBlending;
		for (const mesh of [solid, soft]) mesh.frustumCulled = !screen;
		const holder = new THREE.Group();
		holder.add(solid, soft);
		card = { holder, solid, soft, uniforms, version: "", used: 0 };
		cards.set(key, card);
	}
	card.used = renders;
	if (card.version !== picture.version) {
		setCanvas(card.uniforms.picture.value!, picture.canvas);
		if (picture.overWhite) setCanvas(card.uniforms.overWhite.value!, picture.overWhite);
		card.version = picture.version;
	}
	card.uniforms.opacity.value = opacity;
	// A card that blends in another way, or fades, has no solid pixels.
	card.solid.visible = blend === "normal" && opacity >= SOLID_ALPHA;
	const { src, dst, srcAlpha, dstAlpha } = BLENDING[blend];
	card.soft.material.blendSrc = src;
	card.soft.material.blendDst = dst;
	card.soft.material.blendSrcAlpha = srcAlpha;
	card.soft.material.blendDstAlpha = dstAlpha;
	for (const { material } of [card.solid, card.soft]) {
		material.polygonOffset = !screen && order > 0;
		material.polygonOffsetFactor = -0.02 * order;
		material.polygonOffsetUnits = -4 * order;
	}
	return card;
}

/** What the depth of a model drawn on its own is drawn into, for the card that shows it. */
export function cardDepth(card: SpaceCard3d, width: number, height: number): THREE.WebGLRenderTarget {
	if (card.depth && (card.depth.width !== width || card.depth.height !== height)) {
		card.depth.dispose();
		card.depth = undefined;
	}
	card.depth ??= new THREE.WebGLRenderTarget(width, height, { depthTexture: new THREE.DepthTexture(width, height) });
	card.uniforms.depthPicture.value = card.depth.depthTexture;
	return card.depth;
}

function release(card: SpaceCard3d): void {
	card.uniforms.picture.value?.dispose();
	card.uniforms.overWhite.value?.dispose();
	card.depth?.depthTexture?.dispose();
	card.depth?.dispose();
	card.solid.material.dispose();
	card.soft.material.dispose();
}

/** Ends a render: lets go of the cards no recent one showed. */
export function endCards(): void {
	for (const [key, card] of cards) {
		if (renders - card.used < KEEP_RENDERS) continue;
		release(card);
		cards.delete(key);
	}
}

/** Lets go of every card (for a closed project or new graphics). */
export function releaseCards(): void {
	for (const card of cards.values()) release(card);
	cards.clear();
	plane?.dispose();
	plane = undefined;
}
