// What a lens and the air add to a finished picture of a space: dark corners where things meet, blur away from what the
// camera looks at, a glow around what is bright. Each is drawn from the picture and its depth, on the renderer's own
// canvas; a space that uses none pays nothing.

import * as THREE from "three";

/** The widest blur, of something endlessly far away, as a share of the picture's height. */
const WIDEST_BLUR = 0.03;
/** How far around it a corner darkens a surface, in units (the canvas is about 2.9 high) … */
const CORNER_REACH = 0.35;
/** … and at most this share of the picture's height: seen from very near, a flat surface would be darkened by all that stands before it. */
const WIDEST_CORNER = 0.15;
/** The pictures of the glow, each half as large as the one before. The first is half as large as a frame whose short side is `FRAME`, whatever is drawn: so a small preview glows as far as the file. */
const GLOWS = 5;
const FRAME = 1080;
/** The last two sizes are kept: two compound clips in 3D with a lens each do not take them from each other in every frame. */
const KEPT = 2;
const EYE = new THREE.Camera();

const VERTEX = "varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";
/** How far from the camera a point is, in units. */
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

/** Evens out the grain of the corners, not over an edge, and darkens the picture with them. */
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
uniform sampler2D map; uniform vec2 pixel; uniform float focus; uniform float widest; uniform float edge;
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
		sum += mix(sum / weights, textureLod(map, p, 0.0), smoothstep(radius - edge, radius + edge, width)) * weight;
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

/** Light on light, never past white; over nothing the glow brings an opacity of its own. */
const GLOW = `
uniform sampler2D map; uniform sampler2D glow; uniform float amount; varying vec2 at;
void main() {
	vec4 color = texture2D(map, at);
	vec3 light = min(vec3(1.0), texture2D(glow, at).rgb * amount);
	gl_FragColor = vec4(color.rgb + light * (1.0 - color.rgb), max(color.a, max(light.r, max(light.g, light.b))));
}`;

const PLAIN = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };

function pass(fragmentShader, uniforms, isAdded = false) {
	const material = new THREE.ShaderMaterial({
		uniforms: Object.fromEntries(Object.entries(uniforms).map(([name, value]) => [name, { value }])),
		vertexShader: VERTEX,
		fragmentShader,
		depthTest: false,
		depthWrite: false,
		toneMapped: false,
		...(isAdded ? { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor } : { blending: THREE.NoBlending }),
	});
	const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
	mesh.frustumCulled = false;
	return mesh;
}

function newPasses() {
	const depth = () => ({ depthMap: null, near: 1, far: 1, pixel: new THREE.Vector2() });
	return {
		corners: pass(CORNERS, { ...depth(), spread: new THREE.Vector2(), reach: CORNER_REACH, widest: WIDEST_CORNER }),
		darken: pass(DARKEN, { ...depth(), map: null, corners: null, amount: 1 }),
		blur: pass(BLUR, { ...depth(), map: null, focus: 1, widest: 1, edge: 1 }),
		bright: pass(BRIGHT, { map: null, from: 1 }),
		soften: pass(SOFTEN, { map: null, pixel: new THREE.Vector2(), weight: 1 }),
		add: pass(SOFTEN, { map: null, pixel: new THREE.Vector2(), weight: 1 }, true),
		glow: pass(GLOW, { map: null, glow: null, amount: 1 }),
	};
}

function letGo({ shown, depth, corners, glow, large }) {
	depth.depthTexture.dispose();
	for (const each of [shown, depth, corners, ...(glow ?? []), ...(large ?? [])]) each?.dispose();
}

export class Lens {
	/** How often its pictures of one size were let go of. */
	dropped = 0;
	#passes = null;
	#kept = new Map();

	#targets(width, height) {
		const key = `${width}x${height}`;
		let one = this.#kept.get(key);
		this.#kept.delete(key);
		if (!one) {
			const shown = new THREE.FramebufferTexture(width, height);
			shown.minFilter = shown.magFilter = THREE.LinearFilter;
			one = { shown, depth: new THREE.WebGLRenderTarget(width, height, { depthTexture: new THREE.DepthTexture(width, height) }), corners: null, glow: null, large: null };
		}
		this.#kept.set(key, one);
		for (const [oldest, unused] of this.#kept) {
			if (this.#kept.size <= KEPT) break;
			this.#kept.delete(oldest);
			this.dropped++;
			letGo(unused);
		}
		return one;
	}

	/**
	 * Gives the picture on the renderer's own canvas its look. `focus`: how far away things are sharp, in units.
	 * `drawDepth()` draws the solid things once more, for how far away each point is.
	 */
	draw(gl, { blur, glow, corners }, { camera, focus, width, height, drawDepth }) {
		const passes = (this.#passes ??= newPasses());
		const targets = this.#targets(width, height);
		const { autoClear } = gl;
		/** How many pixels are drawn for one of a frame whose short side is `FRAME`. */
		const unit = Math.min(width, height) / FRAME;
		const draw = (mesh, target, isClean = true) => {
			gl.setRenderTarget(target);
			gl.autoClear = isClean;
			gl.render(mesh, EYE);
		};
		/** The picture so far, for the next pass to read. */
		const take = () => {
			gl.setRenderTarget(null);
			gl.copyFramebufferToTexture(targets.shown);
			return targets.shown;
		};
		const tell = (mesh, values) => {
			for (const name in values) mesh.material.uniforms[name].value = values[name];
		};
		try {
			if (blur > 0 || corners > 0) {
				gl.setRenderTarget(targets.depth);
				gl.autoClear = true;
				drawDepth();
				const told = { depthMap: targets.depth.depthTexture, near: camera.near, far: camera.far, pixel: new THREE.Vector2(1 / width, 1 / height) };
				for (const mesh of [passes.corners, passes.darken, passes.blur]) tell(mesh, told);
			}
			if (corners > 0) {
				// Half as large: they are soft, and evened out as they are put on.
				targets.corners ??= new THREE.WebGLRenderTarget(Math.ceil(width / 2), Math.ceil(height / 2), PLAIN);
				const up = Math.tan((camera.fov * Math.PI) / 360);
				tell(passes.corners, { spread: new THREE.Vector2(up * camera.aspect, up) });
				draw(passes.corners, targets.corners);
				tell(passes.darken, { map: take(), corners: targets.corners.texture, amount: corners });
				draw(passes.darken, null);
			}
			if (blur > 0) {
				tell(passes.blur, { map: take(), focus, widest: blur * WIDEST_BLUR * height, edge: unit });
				draw(passes.blur, null);
			}
			if (glow > 0) {
				const room = (share) => new THREE.WebGLRenderTarget(...[width, height].map((side) => Math.max(1, Math.round(side * share))), PLAIN);
				targets.glow ??= Array.from({ length: GLOWS }, (_, i) => room(1 / unit / 2 ** (i + 1)));
				// A picture that is much larger than the first of them is halved on its way there: no small light is missed.
				targets.large ??= Array.from({ length: Math.max(0, Math.round(Math.log2(unit))) }, (_, i) => room(1 / 2 ** (i + 1)));
				const sizes = targets.glow;
				const down = [...targets.large, ...sizes];
				const shown = take();
				// A strong glow takes in lamps that a dark space shows less bright.
				tell(passes.bright, { map: shown, from: 0.7 - 0.25 * glow });
				draw(passes.bright, down[0]);
				const into = (mesh, from, to, weight) => {
					tell(mesh, { map: from.texture, pixel: new THREE.Vector2(1 / from.width, 1 / from.height), weight });
					draw(mesh, to, mesh !== passes.add);
				};
				for (let i = 1; i < down.length; i++) into(passes.soften, down[i - 1], down[i], 1);
				for (let i = GLOWS - 1; i > 0; i--) into(passes.add, sizes[i], sizes[i - 1], 0.85);
				tell(passes.glow, { map: shown, glow: sizes[0].texture, amount: glow * 0.7 });
				draw(passes.glow, null);
			}
		} finally {
			gl.setRenderTarget(null);
			gl.autoClear = autoClear;
		}
	}

	close() {
		for (const one of this.#kept.values()) letGo(one);
		this.#kept.clear();
		for (const { geometry, material } of Object.values(this.#passes ?? {})) {
			geometry.dispose();
			material.dispose();
		}
	}
}
