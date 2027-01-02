// The effects: for each kind, when it changes nothing, and the passes that draw it. Where the formulas come
// from is in README.md.
//
// An effect reads one picture and answers a new one from the stage's store. `env` says how large the layer is
// (`width`, `height`, in pixels of the picture the effect works on), how many of those pixels one "px" of a
// setting is (`px`: it shrinks with the layer), how many a pixel of a canvas with a short side of 1,080 is (`unit`),
// and the seconds since the clip began.
//
// `frame` marks the effects that go by the frame and not by the layer, or reach past the layer's own edge. They
// get a picture as large as the canvas with the layer in its place on it.

import { colorInto } from "./color.js";
import { E, FLOAT } from "./passes.js";

const color = new Float32Array(4);

/**
 * The key, measured (README.md, "The key"): a colour begins to stay at KEY_BASE + similarity / KEY_BEGIN from the
 * screen's colour, and stays whole softness / KEY_RAMP of the way from there to KEY_END.
 */
export const KEY_BASE = 0.0254;
export const KEY_BEGIN = 119.6;
export const KEY_END = 1.045;
export const KEY_RAMP = 105.3;
/**
 * How much of the screen's colour is taken out of a colour, measured: all that the colour has along the screen's
 * (and KEY_LEAN of what it has across, on the side of the hues before the screen's, up to KEY_LEAN_MOST across),
 * less and less in the last KEY_EDGE before 1 / KEY_WEDGE across for each 1 along. What is left is brightened
 * as if it were all of the pixel, but never from less than KEY_LEFT of it.
 */
export const KEY_LEAN = 0.4;
export const KEY_LEAN_MOST = 0.275;
export const KEY_WEDGE = 4.8;
export const KEY_EDGE = 0.12;
export const KEY_LEFT = 0.55;
/** Where a colour begins to stay and how much further it stays whole, for the settings of a key. */
export function keyRamp(s) {
	const begin = KEY_BASE + s.similarity / KEY_BEGIN;
	return [begin, Math.max((s.softness * (KEY_END - begin)) / KEY_RAMP, 1e-4)];
}

export const EFFECT_WGSL = /* wgsl */ `
/// Brightness, contrast, saturation in \`bcs\`, temperature and tint in \`tt\`, each from -1 to 1.
fn adjusted(c0: vec3f, bcs: vec3f, tt: vec2f) -> vec3f {
	var c = c0 * exp2(bcs.x) * vec3f(1 + 0.2 * tt.x, 1 - 0.2 * tt.y, 1 - 0.2 * tt.x);
	c = (c - 0.5) * (1 + bcs.y) + 0.5;
	let y = luma(c);
	return y + (c - y) * (1 + bcs.z);
}
fn greyed(c: vec3f, share: f32, contrast: f32) -> vec3f {
	let y = (luma(c) - 0.5) * (1 + contrast) + 0.5;
	return mix(c, vec3f(y), share);
}
/// How much of a mask is left at \`d\` pixels from its edge, with a soft edge \`width\` pixels wide.
fn feathered(d: f32, width: f32) -> f32 { return 1 - smoothstep(-0.5 * width, 0.5 * width, d); }

/// A is the picture, B the same blurred. v0.x: how much of their difference is added.
@fragment fn sharpen(in: Corner) -> @location(0) vec4f {
	let a = textureSampleLevel(A, soft, in.uv, 0);
	let b = textureSampleLevel(B, soft, in.uv, 0);
	let alpha = a.a;
	return multiplied(straight(a) + (straight(a) - straight(vec4f(b.rgb, max(b.a, 1e-4)))) * P.v[0].x, alpha);
}
/// v0: strength; the size of a grain in pixels; 1 when each colour has its own; the number of the picture.
/// v1.x: how many places in a pixel are read, each way. The grains melt into each other, and show most between black and white.
@fragment fn grain(in: Corner) -> @location(0) vec4f {
	let src = textureSampleLevel(A, soft, in.uv, 0);
	let t = u32(P.v[0].w);
	// A pixel shows the mean of the grains under v1.x times v1.x places in it. At half the size the places are
	// twice as many each way and so the same ones: the preview is the whole picture made smaller, not a new noise.
	let per = i32(P.v[1].x);
	var n = vec3f(0);
	for (var j = 0; j < per; j++) {
		for (var i = 0; i < per; i++) {
			let cell = (floor(in.at.xy) + (vec2f(f32(i), f32(j)) + 0.5) / f32(per)) / P.v[0].y;
			var one = vec3f(cloud(cell, t));
			if (P.v[0].z > 0) { one = vec3f(one.x, cloud(cell, t + 7919u), cloud(cell, t + 104729u)); }
			n += one;
		}
	}
	n = n / f32(per * per) * 2 - 1;
	let c = straight(src);
	let away = 2 * luma(c) - 1;
	return multiplied(c + n * P.v[0].x * 0.25 * (1 - 0.7 * away * away), src.a);
}
/// What of A is brighter than v0.x: nothing at that brightness, all of it at white.
@fragment fn bright(in: Corner) -> @location(0) vec4f {
	let src = textureSampleLevel(A, soft, in.uv, 0);
	let over = clamp((luma(straight(src)) - P.v[0].x) / max(1 - P.v[0].x, 1e-4), 0.0, 1.0);
	return src * over;
}
/// The blurred bright parts B, v0.x times, on A as the blend mode "screen" does it.
@fragment fn glow(in: Corner) -> @location(0) vec4f {
	let a = textureSampleLevel(A, soft, in.uv, 0);
	let b = min(textureSampleLevel(B, soft, in.uv, 0) * P.v[0].x, vec4f(1));
	return a + b - a * b;
}
/// v0: how dark; where the dark begins and ends, from the middle; width over height.
@fragment fn vignette(in: Corner) -> @location(0) vec4f {
	let src = textureSampleLevel(A, soft, in.uv, 0);
	let far = length((in.uv - 0.5) * P.v[1].xy);
	let dark = smoothstep(P.v[0].y, P.v[0].z, far) * P.v[0].x;
	return vec4f(src.rgb * (1 - dark), src.a);
}
/// How often a scratch or a speck is there when the film is worn through, and how many pictures a scratch stays.
const SCRATCHED = 0.75;
const SPECKED = 0.09;
const SCRATCH_STAYS = 7u;
/// The side of a square that has one speck at most, in "px".
const SPECK_ROOM = 150.0;
/// v0: how much the colours fade; how worn; the number of the picture; pixels a "px". v1.xy: the frame in "px".
@fragment fn film(in: Corner) -> @location(0) vec4f {
	let t = u32(P.v[0].z);
	let wear = P.v[0].y;
	let frame = P.v[1].xy;
	// The film never lies quite still: each picture is a little off.
	let sway = (vec2f(mixed(t, 11u, 0u), mixed(t, 12u, 0u)) - 0.5) * vec2f(2, 5) * wear / frame;
	let src = textureSampleLevel(A, soft, in.uv + sway, 0);
	var c = straight(src);
	let y = luma(c);
	let warm = vec3f(y * 0.95 + 0.07, y * 0.83 + 0.055, y * 0.64 + 0.035);
	c = mix(c, warm, 0.85 * P.v[0].x);
	// The lamp lights the edges less, and flickers.
	c *= 1 - 0.35 * P.v[0].x * smoothstep(0.6, 1.5, length(in.uv * 2 - 1));
	c *= 1 + (mixed(t, 3u, 0u) - 0.5) * 0.16 * wear;
	let px = in.at.xy / P.v[0].w;
	c += (mixed2(px / 1.5, t + 101u) - 0.5) * 0.14 * wear;
	// Up to three scratches, dark or light: each leans and comes and goes along its way, and stays for some pictures.
	for (var i = 0u; i < 3u; i++) {
		let one = (t + i * 3u) / SCRATCH_STAYS * 4u + i;
		if (mixed(one, 21u, 0u) >= SCRATCHED * wear) { continue; }
		let bend = (cloud(vec2f(px.y / 260, 0.5), one) - 0.5) * 6 + (mixed(t, 23u, i) - 0.5) * 3;
		let far = abs(px.x - (0.05 + 0.9 * mixed(one, 22u, 0u)) * frame.x - bend);
		let shown = smoothstep(0.35, 0.6, cloud(vec2f(px.y / 190, 7.5), one));
		c += select(-0.3, 0.38, mixed(one, 24u, 0u) > 0.4) * (1 - smoothstep(0.4, 1.6, far)) * shown;
	}
	// Specks of dust: small ones more often than large ones, long and not round, turned any way, dark or light.
	let room = floor(px / SPECK_ROOM);
	if (mixed2(room, t * 8u + 31u) < SPECKED * wear) {
		let size = mixed2(room, t * 8u + 32u);
		let spot = vec2f(mixed2(room, t * 8u + 33u), mixed2(room, t * 8u + 34u));
		let turn = mixed2(room, t * 8u + 35u) * 3.1416;
		let d = px - (room + 0.1 + 0.8 * spot) * SPECK_ROOM;
		let along = vec2f(d.x * cos(turn) + d.y * sin(turn), d.y * cos(turn) - d.x * sin(turn));
		let edge = (1.5 + 5 * size * size * size) * (1 + 0.35 * sin(3 * atan2(along.y, along.x + 1e-4) + 5 * turn));
		let cover = 1 - smoothstep(0.7, 1.15, length(along * vec2f(0.55, 1)) / edge);
		c = mix(c, vec3f(select(0.06, 0.92, mixed2(room, t * 8u + 36u) > 0.55)), 0.8 * cover);
	}
	return multiplied(c, src.a);
}
/// v0.xy: how far red moves, as a share of the picture. Blue goes the other way. Past its edges the picture
/// goes on as its last pixel.
@fragment fn split(in: Corner) -> @location(0) vec4f {
	let r = textureSampleLevel(A, soft, in.uv - P.v[0].xy, 0);
	let g = textureSampleLevel(A, soft, in.uv, 0);
	let b = textureSampleLevel(A, soft, in.uv + P.v[0].xy, 0);
	return vec4f(r.r, g.g, b.b, max(g.a, max(r.a, b.a)));
}
/// The mean of A over stretches of it, across or down: one pixel of the target for each stretch. v0: how long a
/// stretch is in pixels of A; 0 across or 1 down; how many stretches lie before the middle of A.
@fragment fn stretch(in: Corner) -> @location(0) vec4f {
	let size = vec2f(textureDimensions(A));
	let down = P.v[0].y > 0.5;
	let span = select(size.x, size.y, down);
	let index = floor(select(in.at.x, in.at.y, down)) - P.v[0].z;
	let lo = clamp(span / 2 + index * P.v[0].x, 0.0, span);
	let hi = clamp(span / 2 + (index + 1) * P.v[0].x, 0.0, span);
	// One tap between two pixels reads both.
	let n = clamp(i32(ceil((hi - lo) / 2)), 1, 256);
	var sum = vec4f(0);
	for (var i = 0; i < n; i++) {
		let at = (lo + (f32(i) + 0.5) * (hi - lo) / f32(n)) / span;
		sum += textureSampleLevel(A, soft, select(vec2f(at, in.uv.y), vec2f(in.uv.x, at), down), 0);
	}
	return sum / f32(n);
}
/// Blocks from the middle of the picture. A has one pixel for each block. v0.xy: the size of a block as a share
/// of the picture; v0.zw: how many blocks A has each way.
@fragment fn pixelate(in: Corner) -> @location(0) vec4f {
	let block = floor((in.uv - 0.5) / P.v[0].xy) + P.v[0].zw / 2;
	return textureSampleLevel(A, exact, (block + 0.5) / P.v[0].zw, 0);
}
/// A is the picture, B what is kept of it: white stays, black goes.
@fragment fn cutout(in: Corner) -> @location(0) vec4f {
	return textureSampleLevel(A, soft, in.uv, 0) * luma(textureSampleLevel(B, soft, in.uv, 0).rgb);
}
/// A box is filled from what lies around it. v0: the box, v1: where its left, right, top and bottom are read, both as
/// shares of the picture; v2.xy: the size of the picture in pixels.
@fragment fn erase_around(in: Corner) -> @location(0) vec4f {
	let here = textureSampleLevel(A, soft, in.uv, 0);
	let box = P.v[0];
	if (in.uv.x < box.x || in.uv.y < box.y || in.uv.x > box.z || in.uv.y > box.w) { return here; }
	let reads = P.v[1];
	var places = array<vec2f, 4>(vec2f(reads.x, in.uv.y), vec2f(reads.y, in.uv.y), vec2f(in.uv.x, reads.z), vec2f(in.uv.x, reads.w));
	var sum = vec4f(0);
	for (var i = 0; i < 4; i++) {
		let at = places[i];
		// The nearer a side is, the more it counts; one that is outside of the picture doesn't.
		sum += textureSampleLevel(A, soft, at, 0) * inside(at) / max(length((at - in.uv) * P.v[2].xy), 0.5);
	}
	if (sum.a <= 0) { return here; }
	return multiplied(straight(sum), here.a);
}
/// The box v0 of A, shares of the picture, is filled with B, a picture of the box alone. It is as see-through as before.
@fragment fn erase_fill(in: Corner) -> @location(0) vec4f {
	let here = textureSampleLevel(A, soft, in.uv, 0);
	let at = (in.uv - P.v[0].xy) / (P.v[0].zw - P.v[0].xy);
	let fill = textureSampleLevel(B, soft, at, 0);
	if (inside(at) == 0 || fill.a <= 0) { return here; }
	return multiplied(straight(fill), here.a);
}
/// v0: the side that is kept (0 left, 1 right, 2 top, 3 bottom, 4 the top left quarter); where the mirror is.
@fragment fn mirror(in: Corner) -> @location(0) vec4f {
	var uv = in.uv;
	let side = i32(P.v[0].x);
	let at = P.v[0].y;
	if ((side == 0 || side == 4) && uv.x > at) { uv.x = 2 * at - uv.x; }
	if (side == 1 && uv.x < at) { uv.x = 2 * at - uv.x; }
	if ((side == 2 || side == 4) && uv.y > P.v[0].z) { uv.y = 2 * P.v[0].z - uv.y; }
	if (side == 3 && uv.y < at) { uv.y = 2 * at - uv.y; }
	// Past its edge the picture goes on as its mirror image.
	uv = 1 - abs(1 - (abs(uv) - 2 * floor(abs(uv) / 2)));
	return textureSampleLevel(A, soft, uv, 0);
}
/// v0: the colour of the screen; v1: how far from it a colour has to be to begin to stay, how much further to
/// stay whole, how much of the spill is taken out, 1 to show what stays in white; v2: half a step of the
/// softening, as a share of the picture.
@fragment fn key(in: Corner) -> @location(0) vec4f {
	let src = textureSampleLevel(A, soft, in.uv, 0);
	// What stays is judged on a softened picture, weights 1 2 1 each way: four reads between the pixels.
	let h = P.v[2].xy;
	let near = (textureSampleLevel(A, soft, in.uv + h, 0) + textureSampleLevel(A, soft, in.uv - h, 0)
		+ textureSampleLevel(A, soft, in.uv + vec2f(h.x, -h.y), 0) + textureSampleLevel(A, soft, in.uv + vec2f(-h.x, h.y), 0)) / 4;
	let stays = key_stays(straight(near), P.v[0].rgb, P.v[1].x, P.v[1].y);
	if (P.v[1].w > 0) { return vec4f(vec3f(stays) * src.a, src.a); }
	return vec4f(key_clean(straight(src), P.v[0].rgb, P.v[1].z, stays), stays) * src.a;
}
/// How far a colour is from the screen's: in the plane of the two colour differences, with the screen's own
/// colour at 1 on the first axis, it is what the colour lacks along that axis plus half of what it has across
/// it; a colour brighter than the screen counts as further, a darker one as nearer.
fn key_stays(c: vec3f, screen: vec3f, begin: f32, ramp: f32) -> f32 {
	let k = to_ycc(screen);
	let n = max(dot(k.yz, k.yz), 1e-6);
	let p = to_ycc(c);
	let along = dot(p.yz, k.yz) / n;
	let across = (p.z * k.y - p.y * k.z) / n;
	let far = 1 - along + sqrt(n) * (p.x - k.x) + abs(across) / 2;
	return clamp((far - begin) / max(ramp, 1e-4), 0.0, 1.0);
}
/// The colour that stays, times how much of it stays. A pixel that stays in part is a mix of its own colour and
/// the screen's, so the screen's part is taken out; with spill, as much of the screen's colour as the pixel's
/// own colour leans to it.
fn key_clean(c: vec3f, screen: vec3f, spill: f32, stays: f32) -> vec3f {
	let k = to_ycc(screen);
	let n = max(dot(k.yz, k.yz), 1e-6);
	let p = to_ycc(c);
	let along = dot(p.yz, k.yz) / n;
	let across = (p.z * k.y - p.y * k.z) / n;
	let leans = max(along + ${KEY_LEAN} * clamp(-across, 0.0, ${KEY_LEAN_MOST}), 0.0)
		* clamp((along - abs(across) / ${KEY_WEDGE}) / ${KEY_EDGE}, 0.0, 1.0);
	let out = clamp(mix(1 - stays, leans, spill), 0.0, 1.0);
	let gain = stays / max(max(1 - out, min(stays, ${KEY_LEFT})), 1e-6);
	return clamp(gain * (c - out * screen), vec3f(0), vec3f(stays));
}
/// A line around the shape of A, under it. B is its distance field. v0: the colour of the line; v1: its width
/// in pixels, how much of that fades out, and the opacity at which the shape ends.
@fragment fn line(in: Corner) -> @location(0) vec4f {
	let src = textureSampleLevel(A, soft, in.uv, 0);
	let d = contour_distance(B, A, vec2i(in.at.xy), P.v[1].z);
	let width = P.v[1].x;
	// The fade, or one pixel around its middle where it is thinner than that: in a small picture the line is as wide.
	var begin = width * (1 - P.v[1].y);
	var end = width;
	let middle = (begin + end) / 2;
	if (end - begin < 1) { begin = middle - 0.5; end = middle + 0.5; }
	let cover = 1 - smoothstep(begin, end, d);
	return src + P.v[0] * cover * (1 - src.a);
}
`;

/** Pixels of sigma for each step of a blur's `intensity`, where the short side has 1,080 and the layer fills the canvas. */
export const BLUR_SIGMA = 0.2;

/**
 * The sigma to give a bell curve that is read at whole pixels, so that what it spreads is `sigma`: below one
 * pixel a curve read at its middle and its neighbours spreads less than its sigma says (at 0.4 only as much as
 * 0.28), and a preview at half the size would be sharper than the picture it stands for.
 */
export function sampledSigma(sigma) {
	if (sigma >= 1.2 || sigma <= 0) return sigma;
	const want = sigma * sigma;
	let low = sigma;
	let high = 1.3;
	for (let round = 0; round < 24; round++) {
		const s = (low + high) / 2;
		let weights = 1;
		let spread = 0;
		for (let i = 1; i <= 5; i++) {
			const w = 2 * Math.exp((-0.5 * i * i) / (s * s));
			weights += w;
			spread += w * i * i;
		}
		if (spread / weights < want) low = s;
		else high = s;
	}
	return (low + high) / 2;
}

/**
 * `input` blurred by `sigma` of its own pixels, as a new picture: smaller than `input` when the blur is wide,
 * since nobody can see the difference then. `open` says the picture is see-through past its edges.
 */
export function blurred(stage, input, sigma, open) {
	let by = 1;
	while (sigma / by > 4 && by < 256 && Math.min(input.width, input.height) / by > 4) by *= 2;
	if (by === 1) {
		const curve = sampledSigma(sigma);
		const reach = Math.min(32, Math.ceil(curve * 3));
		stage.set(0, 1 / input.width, 0, curve, reach);
		stage.set(1, open ? 1 : 0);
		stage.set(2, 1, 1, 0, 0);
		const across = stage.to(E.blur, input.width, input.height, input);
		stage.set(0, 0, 1 / across.height, curve, reach);
		stage.set(1, open ? 1 : 0);
		stage.set(2, 1, 1, 0, 0);
		const out = stage.to(E.blur, across.width, across.height, across);
		stage.give(across);
		return out;
	}
	// Halving averages squares of pixels, and reading the small picture stretches it between its pixels: both
	// spread what they touch (by (by² - 1) / 12 and by² / 6), and the bell curve is that much narrower.
	const left = Math.sqrt(Math.max(sigma * sigma - (by * by - 1) / 12 - (by * by) / 6, 0.01)) / by;
	const reach = Math.min(32, Math.ceil(left * 3));
	// The small picture gets room around it as far as the curve reaches, filled with what lies past the edge of
	// `input`: its own last pixel, or nothing. Without it the last small pixel, a mean of many, would go on past
	// the edge. The room makes every halving an exact one, too.
	const room = by * reach;
	const wide = by * Math.ceil((input.width + 2 * room) / by);
	const high = by * Math.ceil((input.height + 2 * room) / by);
	stage.set(0, wide / input.width, high / input.height, -room / input.width, -room / input.height);
	stage.set(1, 0, open ? 1 : 0, 1);
	let small = stage.to(E.copy, wide / 2, high / 2, input);
	for (let d = 2; d < by; d *= 2) {
		stage.set(0, 1, 1, 0, 0);
		stage.set(1, 0, 0, 1);
		const next = stage.to(E.copy, small.width / 2, small.height / 2, small);
		stage.give(small);
		small = next;
	}
	stage.set(0, 1 / small.width, 0, left, reach);
	stage.set(1, 0);
	stage.set(2, 1, 1, 0, 0);
	const across = stage.to(E.blur, small.width, small.height, small);
	stage.give(small);
	// The second line leaves the room out again.
	stage.set(0, 0, 1 / across.height, left, reach);
	stage.set(1, 0);
	stage.set(2, input.width / wide, input.height / high, room / wide, room / high);
	const out = stage.to(E.blur, Math.ceil(input.width / by), Math.ceil(input.height / by), across);
	stage.give(across);
	return out;
}

/** The opacity at which a shape ends for the line around it. */
export const LINE_EDGE = 0.25;

/** The distance field of the shape in `input`, as far as `reach` pixels. The shape is where it is at least `edge` opaque. */
export function field(stage, input, reach, edge = 0.5) {
	stage.set(0, edge);
	let now = stage.to(E.seed, input.width, input.height, input, null, null, null, FLOAT);
	let jump = 1;
	while (jump < reach) jump *= 2;
	// One more pass of single steps at the end mends most of what the jumps miss.
	for (let step = jump; step >= 1; step = step === 1 ? 0 : step / 2) {
		stage.set(0, step);
		const next = stage.to(E.flood, input.width, input.height, now, null, null, null, FLOAT);
		stage.give(now);
		now = next;
	}
	stage.set(0, 1);
	const out = stage.to(E.flood, input.width, input.height, now, null, null, null, FLOAT);
	stage.give(now);
	return out;
}

const SIDES = { left: 0, right: 1, top: 2, bottom: 3, quarter: 4 };
const smooth = (t) => t * t * (3 - 2 * t);

export const EFFECTS = {
	blur: {
		frame: true,
		rest: (s) => !(s.intensity > 0),
		run(stage, input, s, env) {
			return blurred(stage, input, ((s.intensity * BLUR_SIGMA * env.unit * env.scale) / env.width) * input.width, env.open);
		},
	},
	"color-adjust": {
		rest: (s) => !s.brightness && !s.contrast && !s.saturation && !s.temperature && !s.tint,
		run(stage, input, s, env) {
			stage.set(0, s.brightness / 100, s.contrast / 100, s.saturation / 100);
			stage.set(1, s.temperature / 100, s.tint / 100);
			return stage.to(E.adjust, env.width, env.height, input);
		},
	},
	curves: {
		rest: (s, env) => !env.tables.curves(s),
		run(stage, input, s, env) {
			stage.set(0, 1);
			return stage.to(E.table, env.width, env.height, input, env.tables.curves(s));
		},
	},
	lut: {
		rest: (s, env) => !(s.strength > 0) || !env.tables.lut(s.mediaId),
		run(stage, input, s, env) {
			const table = env.tables.lut(s.mediaId);
			stage.set(0, s.strength / 100, table.size ?? 0);
			stage.set(1, table.low[0], table.low[1], table.low[2]);
			stage.set(2, table.high[0], table.high[1], table.high[2]);
			return stage.to(table.size ? E.cube : E.table, env.width, env.height, input, table.entry);
		},
	},
	sharpen: {
		rest: (s) => !(s.intensity > 0),
		run(stage, input, s, env) {
			const soft = blurred(stage, input, ((s.radius * env.px) / env.width) * input.width, false);
			stage.set(0, s.intensity / 50);
			const out = stage.to(E.sharpen, env.width, env.height, input, soft);
			stage.give(soft);
			return out;
		},
	},
	grain: {
		rest: (s) => !(s.intensity > 0),
		run(stage, input, s, env) {
			const size = Math.max(s.size * env.px, 1e-3);
			// At least two places for each grain across a pixel, a power of two so that half the size doubles it.
			let per = 1;
			while (per < 2 / size && per < 8) per *= 2;
			stage.set(0, s.intensity / 100, size, s.colored ? 1 : 0, Math.floor((env.seconds ?? 0) * 24));
			stage.set(1, per);
			return stage.to(E.grain, env.width, env.height, input);
		},
	},
	glow: {
		frame: true,
		rest: (s) => !(s.intensity > 0),
		run(stage, input, s, env) {
			stage.set(0, s.threshold / 100);
			const lit = stage.to(E.bright, input.width, input.height, input);
			const soft = blurred(stage, lit, ((s.radius * env.px) / env.width) * input.width, env.open);
			stage.give(lit);
			stage.set(0, s.intensity / 50);
			const out = stage.to(E.glow, env.width, env.height, input, soft);
			stage.give(soft);
			return out;
		},
	},
	zoom: {
		frame: true,
		rest: (s, env) => zoomNow(s, env.seconds) <= 1,
		run(stage, input, s, env) {
			// A part of the picture over all of it, read between its pixels.
			const times = zoomNow(s, env.seconds);
			const x = s.centerX / 100;
			const y = s.centerY / 100;
			stage.set(0, 1 / times, 1 / times, x - x / times, y - y / times);
			stage.set(1, 0, 0, 1);
			return stage.to(E.copy, env.width, env.height, input);
		},
	},
	vignette: {
		frame: true,
		rest: (s) => !(s.intensity > 0),
		run(stage, input, s, env) {
			const from = 0.5 - 0.45 * (s.size / 100);
			stage.set(0, s.intensity / 100, from, from + 0.45);
			stage.set(1, 1, 1);
			return stage.to(E.vignette, env.width, env.height, input);
		},
	},
	"black-white": {
		rest: (s) => !(s.intensity > 0),
		run(stage, input, s, env) {
			stage.set(0, s.intensity / 100, s.contrast / 100);
			return stage.to(E.grey, env.width, env.height, input);
		},
	},
	"old-film": {
		frame: true,
		rest: (s) => !(s.intensity > 0) && !(s.wear > 0),
		run(stage, input, s, env) {
			stage.set(0, s.intensity / 100, s.wear / 100, Math.floor((env.seconds ?? 0) * 18), env.px);
			stage.set(1, env.width / env.px, env.height / env.px);
			return stage.to(E.film, env.width, env.height, input);
		},
	},
	"rgb-split": {
		frame: true,
		rest: (s) => !(s.distance > 0),
		run(stage, input, s, env) {
			const turn = (s.angle * Math.PI) / 180;
			const far = s.distance * env.px;
			stage.set(0, (Math.cos(turn) * far) / env.width, (Math.sin(turn) * far) / env.height);
			return stage.to(E.split, env.width, env.height, input);
		},
	},
	pixelate: {
		frame: true,
		rest: (s) => !(s.size > 1),
		run(stage, input, s, env) {
			// Each block shows the mean of what it covers: first the means of stretches across, then of those down.
			const block = Math.max(s.size * env.px, 1e-3);
			const bx = (block * input.width) / env.width;
			const by = (block * input.height) / env.height;
			const nx = 2 * Math.ceil(input.width / (2 * bx));
			const ny = 2 * Math.ceil(input.height / (2 * by));
			stage.set(0, bx, 0, nx / 2);
			const across = stage.to(E.stretch, nx, input.height, input);
			stage.set(0, by, 1, ny / 2);
			const means = stage.to(E.stretch, nx, ny, across);
			stage.give(across);
			stage.set(0, block / env.width, block / env.height, nx, ny);
			const out = stage.to(E.pixelate, env.width, env.height, means);
			stage.give(means);
			return out;
		},
	},
	erase: {
		/** Nothing of the box lies in the picture. */
		rest: (s, env) => boxOf(s, env.part, 1, 1).some((side, i) => (i < 2 ? !(side < 1) : !(side > 0))) || !(s.width > 0 && s.height > 0),
		run(stage, input, s, env) {
			// The box in pixels, whole ones: its edge is hard. The layer may have room around it.
			const { room, width, height } = env;
			const [w, h] = [width - 2 * room, height - 2 * room];
			const whole = boxOf(s, env.part, w, h).map((side) => room + Math.round(side));
			const [left, top] = whole;
			const right = Math.max(left + 1, whole[2]);
			const bottom = Math.max(top + 1, whole[3]);
			const box = () => stage.set(0, left / width, top / height, right / width, bottom / height);
			if (!env.plate && s.fill !== "blur" && s.fill !== "pixelate") {
				box();
				// The second pixel of the file off the edge, in its middle, but never one of the box. Outside of the layer nothing is read.
				const [dx, dy] = env.texel.map((size) => Math.max(0.5, 1.5 * size));
				const side = (at, low, high, all) => (at > low && at < high ? at / all : -1);
				stage.set(1, side(left - dx, room, room + w, width), side(right + dx, room, room + w, width), side(top - dy, room, room + h, height), side(bottom + dy, room, room + h, height));
				stage.set(2, width, height);
				return stage.to(E.erase_around, width, height, input);
			}
			// The box alone, see-through where it lies outside: that counts for nothing in a mean.
			const most = 4096;
			const cut = [right - left, bottom - top].map((side) => Math.min(most, side));
			stage.set(0, (right - left) / width, (bottom - top) / height, left / width, top / height);
			stage.set(1, 0, 1, 1);
			const alone = stage.to(E.copy, cut[0], cut[1], env.plate ?? input);
			if (env.plate) {
				box();
				const out = stage.to(E.erase_fill, width, height, input, alone);
				stage.give(alone);
				return out;
			}
			const quarter = Math.max(1, Math.min(...cut) / 4);
			const fill = s.fill === "blur" ? blurred(stage, alone, quarter, true) : EFFECTS.pixelate.run(stage, alone, { size: quarter }, { width: cut[0], height: cut[1], px: 1 });
			stage.give(alone);
			box();
			const out = stage.to(E.erase_fill, width, height, input, fill);
			stage.give(fill);
			return out;
		},
	},
	mirror: {
		frame: true,
		rest: () => false,
		run(stage, input, s, env) {
			stage.set(0, SIDES[s.side] ?? 0, s.position / 100, s.position / 100);
			return stage.to(E.mirror, env.width, env.height, input);
		},
	},
	"green-screen": {
		rest: () => false,
		run(stage, input, s, env) {
			colorInto(color, s.color, 0x00b140ff);
			stage.set(0, color[0], color[1], color[2]);
			const [begin, ramp] = keyRamp(s);
			stage.set(1, begin, ramp, s.spill / 100, s.showMask ? 1 : 0);
			// One step of the softening is a pixel where the short side has 540.
			stage.set(2, env.unit / env.width, env.unit / env.height);
			return stage.to(E.key, env.width, env.height, input);
		},
	},
	outline: {
		rest: (s) => !(s.width > 0),
		/** The line needs room past the layer's own edge. */
		room: (s, env) => Math.ceil((s.width * env.short) / 1080) + 1,
		run(stage, input, s, env) {
			const width = (s.width * env.short) / 1080;
			const whole = input.width === env.width && input.height === env.height;
			let shape = input;
			if (!whole) {
				stage.set(0, 1, 1, 0, 0);
				stage.set(1, 0, 0, 1);
				shape = stage.to(E.copy, env.width, env.height, input);
			}
			const far = field(stage, shape, width + 1, LINE_EDGE);
			colorInto(color, s.color);
			stage.set(0, color[0] * color[3], color[1] * color[3], color[2] * color[3], color[3]);
			stage.set(1, width, s.softness / 100, LINE_EDGE);
			const out = stage.to(E.line, env.width, env.height, shape, far);
			stage.give(far);
			if (shape !== input) stage.give(shape);
			return out;
		},
	},
};

/**
 * The sides of a box in a layer of `w` by `h`: left, top, right, bottom. Its settings are shares of the file's whole
 * picture, of which the layer shows `part`: x, y, width and height as shares.
 */
function boxOf(s, part, w, h) {
	const [x, y] = [(s.x - part[0]) / part[2], (s.y - part[1]) / part[3]];
	const [dx, dy] = [s.width / part[2] / 2, s.height / part[3] / 2];
	return [(x - dx) * w, (y - dy) * h, (x + dx) * w, (y + dy) * h];
}

/** How many times larger a zoom is now: it gets there slowly at both ends. */
export function zoomNow(s, seconds) {
	const most = Math.max(s.amount, 100) / 100;
	if (!(s.ease > 0) || seconds === undefined || seconds === null) return most;
	return 1 + (most - 1) * smooth(Math.min(1, Math.max(0, seconds / s.ease)));
}
