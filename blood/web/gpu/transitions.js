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
	/** The turning box: how far the eye is from its front, in the longer sides of the picture; how much further it goes half-way. */
	cubeFar: 0.8 / 0.7,
	cubeBack: 0.3,
	/** Its floor: how far under the box its picture begins, in heights, and how bright that is at the top. */
	cubeFloor: 0.03,
	cubeGlint: 0.4,
};

export const TRANSITION_WGSL = /* wgsl */ `
const PI = 3.14159265;
const ZOOM_TAPS = ${MEASURED.zoomTaps};
const RIPPLE_RINGS = ${MEASURED.rippleRings};
const RIPPLE_SPEED = ${MEASURED.rippleSpeed};
const RIPPLE_PUSH = ${MEASURED.ripplePush};
const CUBE_FAR = ${MEASURED.cubeFar};
const CUBE_BACK = ${MEASURED.cubeBack};
const CUBE_FLOOR = ${MEASURED.cubeFloor};
const CUBE_GLINT = ${MEASURED.cubeGlint};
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
	// They swell in the first fifth: at its start the picture is as it was.
	let push = (sin(share * (RIPPLE_RINGS * far - RIPPLE_SPEED)) + 0.5) * P.v[0].y * RIPPLE_PUSH * smoothstep(0.0, 0.2, share);
	return mix(going(mirrored(in.uv + p * push)), coming(in.uv), smoothstep(0.2, 1.0, share));
}

/// The picture that goes burns away in many small patches, each with a thin glowing edge in the colour v0.yzw.
@fragment fn mix_burn(in: Corner) -> @location(0) vec4f {
	let size = P.v[1].xy;
	let at = in.uv * size / min(size.x, size.y) * 4;
	// Four sizes of noise, each half as strong as the one before, spread over the whole time.
	let n = (cloud(at, 1u) * 8 + cloud(at * 2, 2u) * 4 + cloud(at * 4, 3u) * 2 + cloud(at * 8, 4u)) / 16;
	let begins = P.v[0].x * 1.05 - 0.05;
	let stays = smoothstep(begins, begins + 0.05, clamp((n - 0.1) / 0.7, 0.0, 1.0));
	let c = mix(coming(in.uv), going(in.uv), stays);
	return vec4f(min(c.rgb + P.v[0].yzw * 5 * stays * (1 - stays) * c.a, vec3f(c.a)), c.a);
}

/// The picture jumps as a whole while one fades into the other, each colour another way, most at the start.
@fragment fn mix_glitch(in: Corner) -> @location(0) vec4f {
	let share = P.v[0].x;
	// Where it jumps to runs through 64 steps across and down, each at its own pace.
	let beat = fract(floor(share * vec2f(1200, 3500)) / 64) - 0.5;
	let jump = beat * 0.3 * (1 - share) * smoothstep(0.0, 0.05, share);
	let r = mix(going(in.uv + jump * 0.2), coming(in.uv + jump * 0.2), share).r;
	let c = mix(going(in.uv + jump * 0.3), coming(in.uv + jump * 0.3), share);
	let b = mix(going(in.uv + jump * 0.5), coming(in.uv + jump * 0.5), share).b;
	return vec4f(min(vec3f(r, c.g, b), vec3f(c.a)), c.a);
}

/// A number from 0 to 1 that wanders from one whole time to the next.
fn wanders(which: u32, time: f32) -> f32 {
	return cloud(vec2f(time, 0), which + 61u);
}
/// Warm light washes over the picture, in broad waves and a few bright spots, while one turns into the other, out of focus.
@fragment fn mix_leak(in: Corner) -> @location(0) vec4f {
	let share = P.v[0].x;
	let size = P.v[1].xy;
	let round = size / min(size.x, size.y);
	let swell = sin(share * PI);
	var light = 4.0;
	for (var i = 0u; i < 13u; i++) {
		let many = vec2f(mixed(i, 2u, 0u), mixed(i, 2u, 1u));
		let late = vec2f(mixed(i, 2u, 2u), mixed(i, 2u, 3u));
		light += sin(in.uv.x * 6 * many.x + 8 * share + late.x) * sin(in.uv.y * 6 * many.y + 6 * share + late.y);
		let spot = vec2f(wanders(2 * i, 1.3 * share), wanders(2 * i + 1, 0.5 * share + 0.25));
		light += 1 - clamp(length((in.uv - spot) * round) * mix(20.0, 70.0, many.x), 0.0, 1.0);
	}
	let glow = pow(abs(light / 11 * vec3f(1, 0.7, 0.6)), vec3f(1, 2 - swell, 1.3)) * swell;
	// The change itself is fast, in the middle.
	let k = select(1 - 0.5 * pow(2 - 2 * share, 10.0), 0.5 * pow(2 * share, 10.0), share < 0.5);
	let near = 0.5 + (in.uv - 0.5) * (1 + 0.05 * swell * wanders(40u, 5 * share));
	var sum = vec4f(0);
	for (var i = 0; i < 24; i++) {
		let turn = f32(i) * 2.39996;
		let uv = near + vec2f(cos(turn), sin(turn)) * (f32(i) + mixed2(in.at.xy, u32(i) + 64u)) / 24 * 0.03 * swell;
		sum += mix(going(uv), coming(uv), k);
	}
	let c = sum / 24;
	return vec4f(min(c.rgb + glow * c.a, vec3f(c.a)), c.a);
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
/// around the middle; the eye looks at it from CUBE_FAR times the longer side before its front. The side that goes turns away to the right and
/// the one that comes turns in from the left, each darker the further it faces away. Below the box lies a
/// floor that shows it faintly.
fn box_at(uv: vec2f, share: f32, tall: f32) -> vec4f {
	let turn = smoothstep(0.0, 1.0, share) * PI / 2;
	let front = CUBE_FAR * max(1.0, tall);
	let eye = front + 0.5;
	let swing = sin(share * PI);
	let zoom = front / (1 + CUBE_BACK * swing);
	let sx = (uv.x - 0.5) / zoom;
	let sy = (uv.y - 0.5) * tall / zoom;
	for (var side = 0; side < 2; side++) {
		let a0 = turn - PI / 4 + (f32(side) - 1) * PI / 2;
		let corner = sqrt(0.5) * vec2f(sin(a0), -cos(a0));
		let run = sqrt(0.5) * vec2f(cos(a0), sin(a0)) - corner;
		// One that faces away from the eye is behind the other.
		if (dot(corner + run / 2, vec2f(0, -eye) - corner) <= 0) { continue; }
		let a = (sx * (eye + corner.y) - corner.x) / (run.x - sx * run.y);
		if (!(a >= 0 && a <= 1)) { continue; }
		let v = sy * (eye + corner.y + a * run.y) / tall + 0.5;
		if (v < 0) { continue; }
		var at = vec2f(a, v);
		var glint = 1.0;
		if (v > 1) {
			let under = v - 1 - CUBE_FLOOR;
			if (under < 0) { continue; }
			at.y = 1 - under;
			if (under > 1) { continue; }
			glint = CUBE_GLINT * (1 - under) * (1 - under) * min(6 * swing, 1.0);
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
