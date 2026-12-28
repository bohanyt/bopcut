// Transitions that a shader mixes of two pictures: A goes, B comes. Each kind has the numbers `picture` hands
// out for it (see blood/reel/README.md) and one pass.
//
//   v0  how far it is, 0 to 1; then up to three numbers of the kind
//   v1  the size of the pictures in pixels; then what is left of the kind's numbers

import { E } from "./passes.js";

/** Measured from pictures of the editor before this one; README.md says how. */
export const MEASURED = {
	/** How many taps a smear gets. */
	zoomTaps: 40,
	/** Rings per short side at the end of a ripple, in radians; how fast they run; how far they push. */
	rippleRings: 69.4,
	rippleSpeed: 50.0,
	ripplePush: 1 / 7.5,
	/** The turning box: how far the eye is, in widths; how much smaller it is drawn half-way (times four). */
	cubeEye: 2.55,
	cubeBack: 0.93,
	/** Its floor: how far under the box its picture begins, in heights; how bright; how fast that fades. */
	cubeFloor: 0.03,
	cubeGlint: 0.36,
	cubeFade: 1.5,
};

export const TRANSITION_WGSL = /* wgsl */ `
const PI = 3.14159265;
const ZOOM_TAPS = ${MEASURED.zoomTaps};
const RIPPLE_RINGS = ${MEASURED.rippleRings};
const RIPPLE_SPEED = ${MEASURED.rippleSpeed};
const RIPPLE_PUSH = ${MEASURED.ripplePush};
const CUBE_EYE = ${MEASURED.cubeEye};
const CUBE_BACK = ${MEASURED.cubeBack};
const CUBE_FLOOR = ${MEASURED.cubeFloor};
const CUBE_GLINT = ${MEASURED.cubeGlint};
const CUBE_FADE = ${MEASURED.cubeFade};
fn going(uv: vec2f) -> vec4f { return textureSampleLevel(A, soft, uv, 0); }
fn coming(uv: vec2f) -> vec4f { return textureSampleLevel(B, soft, uv, 0); }

@fragment fn mix_fade(in: Corner) -> @location(0) vec4f { return mix(going(in.uv), coming(in.uv), P.v[0].x); }

/// An edge that travels the way v0.yz says, v0.w soft.
@fragment fn mix_wipe(in: Corner) -> @location(0) vec4f {
	let along = dot(in.uv - 0.5, P.v[0].yz) + 0.5;
	let soft_edge = max(P.v[0].w, 1e-5);
	let edge = P.v[0].x * (1 + soft_edge);
	return mix(coming(in.uv), going(in.uv), smoothstep(edge - soft_edge, edge, along));
}

/// A circle from the middle: v0.y is 1 when it opens on what comes, 0 when it closes on what goes.
@fragment fn mix_circle(in: Corner) -> @location(0) vec4f {
	let size = P.v[1].xy;
	let far = length((in.uv - 0.5) * size) / (0.5 * length(size));
	let soft_edge = max(P.v[0].z, 1e-5);
	if (P.v[0].y > 0.5) {
		let edge = P.v[0].x * (1 + soft_edge);
		return mix(coming(in.uv), going(in.uv), smoothstep(edge - soft_edge, edge, far));
	}
	let edge = (1 - P.v[0].x) * (1 + soft_edge);
	return mix(going(in.uv), coming(in.uv), smoothstep(edge - soft_edge, edge, far));
}

/// Both pictures are smeared towards a point that travels from the left quarter to the right one, while one
/// fades into the other late and fast. v0.y: how long the smear is at its most, as a share of the way to
/// that point.
@fragment fn mix_zoom(in: Corner) -> @location(0) vec4f {
	let share = P.v[0].x;
	let swing = sin(share * PI);
	let reach = P.v[0].y * swing * swing;
	let to = vec2f(0.25 + 0.5 * share, 0.5) - in.uv;
	let k = select(1 - 0.5 * exp2(10 - 20 * share), 0.5 * exp2(20 * share - 10), share < 0.5);
	let taps = select(i32(ZOOM_TAPS), 1i, reach <= 0);
	// Each pixel begins its taps at another place between two of them: stripes become fine noise.
	let start = select(mixed2(in.at.xy, 0u), 0.5, taps == 1);
	var sum = vec4f(0);
	var weight = 0.0;
	for (var i = 0; i < taps; i++) {
		let t = (f32(i) + start) / f32(taps);
		let w = select(4 * (t - t * t), 1.0, taps == 1);
		let uv = in.uv + to * reach * t;
		sum += mix(going(uv), coming(uv), k) * w;
		weight += w;
	}
	return sum / weight;
}

/// Blocks that grow until the middle of the transition and shrink again, in fifty steps. A block's edge runs
/// through the middle of the picture. v0.y: the largest block, in fifths of the short side.
@fragment fn mix_blocks(in: Corner) -> @location(0) vec4f {
	let share = P.v[0].x;
	let size = P.v[1].xy;
	let steps = ceil(min(share, 1 - share) * 50 - 1e-4) / 50;
	let block = P.v[0].y * 0.2 * steps * min(size.x, size.y);
	var uv = in.uv;
	if (block > 1) { uv = ((floor((in.uv * size - size / 2) / block) + 0.5) * block + size / 2) / size; }
	return mix(going(uv), coming(uv), share);
}

/// A picture that goes on past its edges as its mirror image.
fn mirrored(uv: vec2f) -> vec2f { return 1 - abs(1 - (abs(uv) - 2 * floor(abs(uv) / 2))); }

/// Rings around the middle push the picture that goes in and out, more of them as it goes on; the picture that
/// comes fades in still. v0.y: how strong.
@fragment fn mix_ripple(in: Corner) -> @location(0) vec4f {
	let share = P.v[0].x;
	let size = P.v[1].xy;
	let p = in.uv - 0.5;
	let far = length(p * size) / min(size.x, size.y);
	let push = (sin(share * (RIPPLE_RINGS * far - RIPPLE_SPEED)) + 0.5) * P.v[0].y * RIPPLE_PUSH;
	return mix(going(mirrored(in.uv + p * push)), coming(in.uv), smoothstep(0.2, 1.0, share));
}

/// The picture that goes burns away in patches, with a glowing edge in the colour v0.yzw.
@fragment fn mix_burn(in: Corner) -> @location(0) vec4f {
	let share = P.v[0].x;
	let size = P.v[1].xy;
	let at = in.uv * size / min(size.x, size.y);
	let n = (cloud(at * 3, 1u) * 4 + cloud(at * 6, 2u) * 2 + cloud(at * 12, 3u)) / 7;
	// More than nothing where the fire has been.
	let burnt = share - n;
	let c = mix(going(in.uv), coming(in.uv), smoothstep(-0.002, 0.002, burnt));
	let heat = smoothstep(-0.004, 0.0, burnt) * (1 - smoothstep(0.0, 0.03, burnt));
	let ends = smoothstep(0.0, 0.08, share) * (1 - smoothstep(0.92, 1.0, share));
	let fire = (P.v[0].yzw * 2 * heat + vec3f(heat * heat * heat)) * ends;
	return vec4f(min(c.rgb + fire * c.a, vec3f(c.a)), c.a);
}

/// Strips of the picture jump sideways and its colours part, most in the middle of the transition.
@fragment fn mix_glitch(in: Corner) -> @location(0) vec4f {
	let share = P.v[0].x;
	let strength = sin(share * PI);
	let beat = u32(share * 15);
	let strip = u32(in.uv.y * (8 + 24 * mixed(beat, 1u, 0u)));
	let jump = (mixed(strip, beat, 5u) - 0.5) * 0.08 * strength * step(0.7, mixed(strip, beat, 9u));
	let apart = vec2f(0.006 * strength, 0);
	let uv = in.uv + vec2f(jump, 0);
	let r = mix(going(uv - apart), coming(uv - apart), share);
	let g = mix(going(uv), coming(uv), share);
	let b = mix(going(uv + apart), coming(uv + apart), share);
	return vec4f(r.r, g.g, b.b, max(g.a, max(r.a, b.a)));
}

/// Warm light floods the picture from the left while one fades into the other, out of focus.
@fragment fn mix_leak(in: Corner) -> @location(0) vec4f {
	let share = P.v[0].x;
	let size = P.v[1].xy;
	let short = min(size.x, size.y);
	let swing = sin(share * PI);
	var sum = vec4f(0);
	for (var i = 0; i < 12; i++) {
		let turn = f32(i) * 2.39996;
		let far = sqrt((f32(i) + 0.5) / 12) * 0.02 * swing * short;
		let uv = in.uv + vec2f(cos(turn), sin(turn)) * far / size;
		sum += mix(going(uv), coming(uv), share);
	}
	let c = sum / 12;
	let at = (in.uv - vec2f(0.5 * share - 0.1, 0.3)) * size / short;
	let light = (vec3f(1.0, 0.8, 0.45) * exp(-2.2 * dot(at, at)) * 1.6 + vec3f(0.25, 0.11, 0.05)) * swing;
	return vec4f(min(c.rgb + light * c.a, vec3f(c.a)), c.a);
}

/// A wipe that pulls both pictures towards the middle at its edge: the one that goes is drawn as much smaller
/// as it has gone there, the one that comes as much smaller as it has yet to come.
@fragment fn mix_warp(in: Corner) -> @location(0) vec4f {
	let along = dot(in.uv - 0.5, P.v[0].yz) + 0.5;
	let soft_edge = max(P.v[0].w, 1e-5);
	let edge = P.v[0].x * (1 + soft_edge);
	let t = smoothstep(edge - soft_edge, edge, along);
	let p = in.uv - 0.5;
	return mix(coming(0.5 + p * (1 - t)), going(0.5 + p * t), t);
}

/// One point of the turning box. Seen from above, as x and depth in widths of the picture, the box is a square
/// around the middle; the eye looks at it from CUBE_EYE widths. The side that goes turns away to the right and
/// the one that comes turns in from the left, each darker the further it faces away. Below the box lies a
/// floor that shows it faintly.
fn box_at(uv: vec2f, share: f32, tall: f32) -> vec4f {
	let turn = smoothstep(0.0, 1.0, share) * PI / 2;
	let zoom = (CUBE_EYE - 0.5) * (1 - CUBE_BACK * share * (1 - share));
	let sx = (uv.x - 0.5) / zoom;
	let sy = (uv.y - 0.5) * tall / zoom;
	for (var side = 0; side < 2; side++) {
		let a0 = turn - PI / 4 + (f32(side) - 1) * PI / 2;
		let corner = sqrt(0.5) * vec2f(sin(a0), -cos(a0));
		let run = sqrt(0.5) * vec2f(cos(a0), sin(a0)) - corner;
		let a = (sx * (CUBE_EYE + corner.y) - corner.x) / (run.x - sx * run.y);
		if (!(a >= 0 && a <= 1)) { continue; }
		let v = sy * (CUBE_EYE + corner.y + a * run.y) / tall + 0.5;
		if (v < 0) { continue; }
		var at = vec2f(a, v);
		var glint = 1.0;
		if (v > 1) {
			let under = v - 1 - CUBE_FLOOR;
			if (under < 0) { continue; }
			at.y = 1 - under;
			glint = CUBE_GLINT * max(0.0, 1 - CUBE_FADE * under);
		}
		if (side == 0) {
			let c = coming(at);
			return vec4f(c.rgb * (0.5 + 0.5 * sin(turn)), c.a) * glint;
		}
		let c = going(at);
		return vec4f(c.rgb * (0.5 + 0.5 * cos(turn)), c.a) * glint;
	}
	return vec4f(0);
}
/// The box, from four points in each pixel so that its edges are smooth.
@fragment fn mix_cube(in: Corner) -> @location(0) vec4f {
	let size = P.v[1].xy;
	let tall = size.y / size.x;
	var sum = vec4f(0);
	for (var i = 0; i < 4; i++) {
		let off = vec2f(f32(i & 1) - 0.5 + (f32(i >> 1u) - 0.5) * 0.5, f32(i >> 1u) - 0.5 - (f32(i & 1) - 0.5) * 0.5) * 0.5;
		sum += box_at(in.uv + off / size, P.v[0].x, tall);
	}
	return sum / 4;
}
`;

const FADE = "mix_fade";
/** The shader of each kind. One this version does not know fades. */
const SHADER = {
	wipe: "mix_wipe",
	circle: "mix_circle",
	"cross-zoom": "mix_zoom",
	pixelize: "mix_blocks",
	ripple: "mix_ripple",
	burn: "mix_burn",
	glitch: "mix_glitch",
	"film-burn": "mix_leak",
	warp: "mix_warp",
	cube: "mix_cube",
};

/** Writes the numbers of a transition and answers its shader. */
export function setTransition(stage, kind, share, numbers, width, height) {
	const n = numbers ?? [];
	stage.set(0, share, n[0] ?? 0, n[1] ?? 0, n[2] ?? 0);
	stage.set(1, width, height, n[3] ?? 0, n[4] ?? 0);
	return E[SHADER[kind] ?? FADE];
}
