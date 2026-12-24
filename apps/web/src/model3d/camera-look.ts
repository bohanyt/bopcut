// What a camera's lens and the air add to a finished 3D scene picture: soft dark corners where things meet, a blurred
// background, and a glow around what is bright (see `look` in space3d/camera). Each is drawn from the picture and its
// depth, on the renderer's own canvas, and a scene that uses none pays nothing.
import * as THREE from "three";
import type { CameraLook } from "@/space3d/camera";

/** The widest blur, as a part of the picture's height, of something endlessly far away. */
const WIDEST_BLUR = 0.03;
/** How far around it a corner darkens a surface, in the 3D code's units (the canvas is about 2.9 high). */
const CORNER_REACH = 0.35;
/** And at most this part of the picture's height: seen from very near, a flat surface would take in all that stands before it, as grey cloth. */
const WIDEST_CORNER = 0.15;
/** The pictures of the glow, each half as large as the one before. */
const GLOW_SIZES = 5;
const eye = new THREE.Camera();

const VERTEX = "varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";
/** How far from the camera a pixel is, in the 3D code's units. */
const DEPTH = `
uniform sampler2D depthMap; uniform float near; uniform float far;
float distanceAt(vec2 p) { float d = textureLod(depthMap, p, 0.0).x; return near * far / (far - d * (far - near)); }
`;

const CORNERS = `
${DEPTH}
uniform vec2 pixel; uniform vec2 spread; uniform float reach; uniform float widest;
varying vec2 at;
vec3 placeAt(vec2 p) { float z = distanceAt(p); return vec3((p * 2.0 - 1.0) * spread * z, -z); }
void main() {
	if (texture2D(depthMap, at).x >= 1.0) { gl_FragColor = vec4(1.0); return; }
	// This picture is half as large, so its pixels lie between those of the depth: from one of them, or flat ground gets stripes.
	vec2 own = (floor(at / pixel) + 0.5) * pixel;
	vec3 here = placeAt(own);
	// The side that changes less: across an edge the other would mix two surfaces.
	vec3 r = placeAt(own + vec2(pixel.x, 0.0)) - here, l = here - placeAt(own - vec2(pixel.x, 0.0));
	vec3 u = placeAt(own + vec2(0.0, pixel.y)) - here, d = here - placeAt(own - vec2(0.0, pixel.y));
	vec3 normal = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
	float turn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
	float around = min(reach, widest * 2.0 * spread.y * -here.z), hidden = 0.0;
	for (int i = 0; i < 20; i++) {
		float share = (float(i) + 0.5) / 20.0, angle = turn + float(i) * 2.3999632;
		vec2 step = vec2(cos(angle), sin(angle)) * around * sqrt(share) / (spread * -here.z * 2.0);
		vec3 to = placeAt((floor(clamp(own + step, vec2(0.0), vec2(0.9999)) / pixel) + 0.5) * pixel) - here;
		float away = length(to);
		hidden += max(0.0, dot(normal, to) / max(away, 1e-4) - 0.12) * smoothstep(1.0, 0.0, away / (around * 1.5));
	}
	gl_FragColor = vec4(vec3(clamp(1.0 - hidden / 20.0 * 3.6, 0.0, 1.0)), 1.0);
}`;

/** Evens out the grain of the corners, without going over an edge, and darkens the picture with them. */
const DARKEN = `
${DEPTH}
uniform sampler2D map; uniform sampler2D corners; uniform vec2 pixel; uniform float amount;
varying vec2 at;
void main() {
	float here = distanceAt(at), sum = 0.0, weights = 0.0;
	for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
		vec2 p = at + vec2(float(x), float(y)) * pixel * 2.0;
		float weight = max(1e-4, 1.0 - abs(distanceAt(p) - here) / (here * 0.03));
		sum += textureLod(corners, p, 0.0).x * weight; weights += weight;
	}
	vec4 color = texture2D(map, at);
	gl_FragColor = vec4(color.rgb * mix(1.0, sum / weights, amount), color.a);
}`;

const BLUR = `
${DEPTH}
uniform sampler2D map; uniform vec2 pixel; uniform float focus; uniform float widest;
varying vec2 at;
// Half as wide again in front of the focus at most. What is about as far as the focus stays quite sharp.
float widthAt(float z) { return widest * min(1.5, max(0.0, abs(z - focus) / z - 0.04)); }
void main() {
	float here = distanceAt(at), own = widthAt(here);
	float around = widest * 1.5, weights = around / 224.0;
	vec4 sum = texture2D(map, at) * weights;
	float turn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
	for (int i = 0; i < 56; i++) {
		// Closer together near the middle, so a slight blur has enough of them too; each counts for the ring it stands for.
		float radius = around * (float(i) + 0.5) / 56.0, weight = radius / 28.0, angle = turn + float(i) * 2.3999632;
		vec2 p = at + vec2(cos(angle), sin(angle)) * radius * pixel;
		float z = distanceAt(p), width = widthAt(z);
		// What is behind does not spill over what is sharp in front of it.
		if (z > here) width = min(width, own * 2.0);
		sum += mix(sum / weights, textureLod(map, p, 0.0), smoothstep(radius - 1.0, radius + 1.0, width)) * weight;
		weights += weight;
	}
	gl_FragColor = sum / weights;
}`;

const BRIGHT = `
uniform sampler2D map; uniform float from; varying vec2 at;
void main() {
	vec4 color = texture2D(map, at);
	// A strong color alone does not glow, what is nearly white does.
	float light = mix(max(color.r, max(color.g, color.b)), dot(color.rgb, vec3(0.2126, 0.7152, 0.0722)), 0.6);
	gl_FragColor = vec4(color.rgb * smoothstep(from, from + 0.3, light), 1.0);
}`;
/** A tent of nine, on the way down and up again. */
const SOFTEN = `
uniform sampler2D map; uniform vec2 pixel; uniform float weight; varying vec2 at;
void main() {
	vec3 sum = texture2D(map, at).rgb * 4.0;
	for (int i = 0; i < 4; i++) {
		vec2 side = i < 2 ? vec2(float(i) * 2.0 - 1.0, 0.0) : vec2(0.0, float(i) * 2.0 - 5.0);
		vec2 corner = vec2(i < 2 ? -1.0 : 1.0, mod(float(i), 2.0) * 2.0 - 1.0);
		sum += textureLod(map, at + side * pixel, 0.0).rgb * 2.0 + textureLod(map, at + corner * pixel, 0.0).rgb;
	}
	gl_FragColor = vec4(sum / 16.0 * weight, 1.0);
}`;
/** Light on light, never past white; over nothing the glow brings its own opacity. */
const GLOW = `
uniform sampler2D map; uniform sampler2D glow; uniform float amount; varying vec2 at;
void main() {
	vec4 color = texture2D(map, at);
	vec3 light = min(vec3(1.0), texture2D(glow, at).rgb * amount);
	gl_FragColor = vec4(color.rgb + light * (1.0 - color.rgb), max(color.a, max(light.r, max(light.g, light.b))));
}`;

type Pass = THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
type Kept = {
	width: number; height: number;
	shown: THREE.FramebufferTexture;
	depth: THREE.WebGLRenderTarget;
	corners?: THREE.WebGLRenderTarget;
	glow?: THREE.WebGLRenderTarget[];
};
let kept: Kept | undefined;
let passes: Record<"corners" | "darken" | "blur" | "bright" | "soften" | "add" | "glow", Pass> | undefined;

function pass(fragmentShader: string, uniforms: Record<string, unknown>, adds = false): Pass {
	const material = new THREE.ShaderMaterial({
		uniforms: Object.fromEntries(Object.entries(uniforms).map(([name, value]) => [name, { value }])),
		vertexShader: VERTEX, fragmentShader, depthTest: false, depthWrite: false, toneMapped: false,
		...(adds ? { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor } : { blending: THREE.NoBlending }),
	});
	const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
	mesh.frustumCulled = false;
	return mesh;
}

function thePasses(): NonNullable<typeof passes> {
	const depth = { depthMap: null, near: 1, far: 1, pixel: new THREE.Vector2() };
	return (passes ??= {
		corners: pass(CORNERS, { ...depth, pixel: new THREE.Vector2(), spread: new THREE.Vector2(), reach: CORNER_REACH, widest: WIDEST_CORNER }),
		darken: pass(DARKEN, { ...depth, pixel: new THREE.Vector2(), map: null, corners: null, amount: 1 }),
		blur: pass(BLUR, { ...depth, pixel: new THREE.Vector2(), map: null, focus: 1, widest: 1 }),
		bright: pass(BRIGHT, { map: null, from: 1 }),
		soften: pass(SOFTEN, { map: null, pixel: new THREE.Vector2(), weight: 1 }),
		add: pass(SOFTEN, { map: null, pixel: new THREE.Vector2(), weight: 1 }, true),
		glow: pass(GLOW, { map: null, glow: null, amount: 1 }),
	});
}

const plain = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false } as const;

function theKept(width: number, height: number): Kept {
	if (kept?.width === width && kept.height === height) return kept;
	letGo();
	const shown = new THREE.FramebufferTexture(width, height);
	shown.minFilter = shown.magFilter = THREE.LinearFilter;
	return (kept = { width, height, shown, depth: new THREE.WebGLRenderTarget(width, height, { depthTexture: new THREE.DepthTexture(width, height) }) });
}

function letGo(): void {
	if (!kept) return;
	kept.shown.dispose();
	kept.depth.depthTexture?.dispose();
	kept.depth.dispose();
	kept.corners?.dispose();
	for (const target of kept.glow ?? []) target.dispose();
	kept = undefined;
}

/** Lets go of what is kept for the next picture (for a closed project or new graphics). */
export function releaseCameraLook(): void {
	letGo();
	for (const { geometry, material } of Object.values(passes ?? {})) {
		geometry.dispose();
		material.dispose();
	}
	passes = undefined;
}

/**
 * Gives the picture on the renderer's own canvas (`width` by `height`) its look. `drawDepth` draws the scene's solid things
 * once more, for how far each pixel is.
 */
export function drawCameraLook({ gl, look, camera, focus, width, height, drawDepth }: {
	gl: THREE.WebGLRenderer; look: CameraLook; camera: THREE.PerspectiveCamera;
	/** How far away things are sharp, in the 3D code's units. */
	focus: number; width: number; height: number; drawDepth: () => void;
}): void {
	const { corners, darken, blur, bright, soften, add, glow } = thePasses();
	const targets = theKept(width, height);
	const autoClear = gl.autoClear;
	const draw = (mesh: Pass, target: THREE.WebGLRenderTarget | null, clear = true) => {
		gl.setRenderTarget(target);
		gl.autoClear = clear;
		gl.render(mesh, eye);
	};
	/** The picture so far, for the next pass to read. */
	const take = () => {
		gl.setRenderTarget(null);
		gl.copyFramebufferToTexture(targets.shown);
		return targets.shown;
	};
	try {
		if (look.blur > 0 || look.corners > 0) {
			gl.setRenderTarget(targets.depth);
			gl.autoClear = true;
			drawDepth();
			for (const { material: { uniforms } } of [corners, darken, blur]) {
				uniforms.depthMap.value = targets.depth.depthTexture;
				uniforms.near.value = camera.near;
				uniforms.far.value = camera.far;
				uniforms.pixel.value.set(1 / width, 1 / height);
			}
		}
		if (look.corners > 0) {
			// Half as large: they are soft, and evened out as they are put on.
			targets.corners ??= new THREE.WebGLRenderTarget(Math.ceil(width / 2), Math.ceil(height / 2), plain);
			const up = Math.tan((camera.fov * Math.PI) / 360);
			corners.material.uniforms.spread.value.set(up * camera.aspect, up);
			draw(corners, targets.corners);
			Object.assign(darken.material.uniforms.map, { value: take() });
			darken.material.uniforms.corners.value = targets.corners.texture;
			darken.material.uniforms.amount.value = look.corners;
			draw(darken, null);
		}
		if (look.blur > 0) {
			blur.material.uniforms.map.value = take();
			blur.material.uniforms.focus.value = focus;
			blur.material.uniforms.widest.value = look.blur * WIDEST_BLUR * height;
			draw(blur, null);
		}
		if (look.glow > 0) {
			targets.glow ??= Array.from({ length: GLOW_SIZES }, (_, index) => {
				const part = 2 ** (index + 1);
				return new THREE.WebGLRenderTarget(Math.max(1, Math.round(width / part)), Math.max(1, Math.round(height / part)), plain);
			});
			const sizes = targets.glow;
			const shown = take();
			bright.material.uniforms.map.value = shown;
			// A strong glow takes in lamps that a dark scene shows less bright.
			bright.material.uniforms.from.value = 0.7 - 0.25 * look.glow;
			draw(bright, sizes[0]);
			const blurInto = (mesh: Pass, from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget, weight: number) => {
				mesh.material.uniforms.map.value = from.texture;
				mesh.material.uniforms.pixel.value.set(1 / from.width, 1 / from.height);
				mesh.material.uniforms.weight.value = weight;
				draw(mesh, to, mesh !== add);
			};
			for (let index = 1; index < sizes.length; index++) blurInto(soften, sizes[index - 1], sizes[index], 1);
			for (let index = sizes.length - 1; index > 0; index--) blurInto(add, sizes[index], sizes[index - 1], 0.85);
			glow.material.uniforms.map.value = shown;
			glow.material.uniforms.glow.value = sizes[0].texture;
			glow.material.uniforms.amount.value = look.glow * 0.7;
			draw(glow, null);
		}
	} finally {
		gl.setRenderTarget(null);
		gl.autoClear = autoClear;
	}
}
