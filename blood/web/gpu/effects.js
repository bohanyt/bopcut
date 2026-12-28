// The effects: for each kind, when it changes nothing, and the passes that draw it. Where the formulas come
// from is in README.md.
//
// An effect reads one picture and answers a new one from the stage's store. `env` says how large the layer is
// (`width`, `height`, in pixels of the picture the effect works on), how many of those pixels one "px" of a
// setting is (`unit`), and the seconds since the clip began.

import { colorInto } from "./color.js";
import { E, FLOAT } from "./passes.js";

const color = new Float32Array(4);

/** The key, measured: how steeply a colour's distance from the screen's counts, and the steps of `similarity` and `softness` that are 1 of it. */
export const KEY_GAIN = 2.5;
export const KEY_BEGIN = 47.4;
export const KEY_RAMP = 60;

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
@fragment fn grain(in: Corner) -> @location(0) vec4f {
	let src = textureSampleLevel(A, soft, in.uv, 0);
	let cell = in.at.xy / P.v[0].y;
	let t = u32(P.v[0].w);
	var n = vec3f(mixed2(cell, t));
	if (P.v[0].z > 0) { n = vec3f(n.x, mixed2(cell, t + 7919u), mixed2(cell, t + 104729u)); }
	return multiplied(straight(src) + (n - 0.5) * P.v[0].x, src.a);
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
/// v0: how much the colours fade; how worn; the number of the picture; pixels a "px".
@fragment fn film(in: Corner) -> @location(0) vec4f {
	let t = u32(P.v[0].z);
	let wear = P.v[0].y;
	// An unsteady picture: it jumps a little up or down.
	let jump = (mixed(t, 11u, 0u) - 0.5) * 0.004 * wear;
	let uv = in.uv + vec2f(0, jump);
	let src = textureSampleLevel(A, soft, uv, 0);
	var c = straight(src);
	let y = luma(c);
	let warm = vec3f(y * 1.07 + 0.03, y * 0.95 + 0.02, y * 0.78);
	c = mix(c, warm, P.v[0].x);
	// Flicker, a scratch and dust.
	c *= 1 + (mixed(t, 3u, 0u) - 0.5) * 0.16 * wear;
	let px = in.at.xy / P.v[0].w;
	let line_at = mixed(t, 5u, 0u) * P.v[1].x;
	let scratch = (1 - smoothstep(0.0, 1.5, abs(px.x - line_at))) * step(0.5, mixed(t, 7u, 0u));
	c += vec3f(scratch * 0.35 * wear);
	let dust = step(1 - 0.0025 * wear, mixed2(px / 6, t + 31u));
	c = mix(c, vec3f(0.08), dust * 0.8);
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
/// stay whole, how much of the screen's light is taken off, 1 to show what stays in white.
@fragment fn key(in: Corner) -> @location(0) vec4f {
	let src = textureSampleLevel(A, soft, in.uv, 0);
	let c = straight(src);
	let stays = key_stays(c, P.v[0].rgb, P.v[1].x, P.v[1].y);
	if (P.v[1].w > 0) { return vec4f(vec3f(stays) * src.a, src.a); }
	return multiplied(key_clean(c, P.v[0].rgb, P.v[1].z), src.a * stays);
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
	let far = ${KEY_GAIN} * (1 - along + sqrt(n) * (p.x - k.x) + abs(across) / 2);
	return clamp((far - begin) / max(ramp, 1e-4), 0.0, 1.0);
}
fn key_clean(c: vec3f, screen: vec3f, share: f32) -> vec3f {
	let most = max(c.r, c.b);
	return vec3f(c.r, min(c.g, mix(c.g, most, share)), c.b);
}
/// A line around the shape of A, under it. B is its distance field. v0: the colour of the line; v1: its width
/// in pixels, how much of that fades out, and the opacity at which the shape ends.
@fragment fn line(in: Corner) -> @location(0) vec4f {
	let src = textureSampleLevel(A, soft, in.uv, 0);
	let d = contour_distance(B, A, vec2i(in.at.xy), P.v[1].z);
	let width = P.v[1].x;
	// The fade, or one pixel around the line's end where there is none.
	var begin = width * (1 - P.v[1].y);
	var end = width;
	if (end - begin < 1) { begin = width - 0.5; end = width + 0.5; }
	let cover = 1 - smoothstep(begin, end, d);
	return src + P.v[0] * cover * (1 - src.a);
}
`;

/** Pixels of sigma for each step of a blur's `intensity`, where the short side has 1,080 and the layer fills the canvas. */
export const BLUR_SIGMA = 0.2;

/**
 * `input` blurred by `sigma` of its own pixels, as a new picture: smaller than `input` when the blur is wide,
 * since nobody can see the difference then. `open` says the picture is see-through past its edges.
 */
export function blurred(stage, input, sigma, open) {
	let by = 1;
	while (sigma / by > 4 && by < 256 && Math.min(input.width, input.height) / by > 4) by *= 2;
	let from = input;
	for (let d = 1; d < by; d *= 2) {
		stage.set(0, 1, 1, 0, 0);
		stage.set(1, 0, open ? 1 : 0, 1);
		const next = stage.to(E.copy, Math.ceil(from.width / 2), Math.ceil(from.height / 2), from);
		if (from !== input) stage.give(from);
		from = next;
	}
	// Halving averages squares of pixels, and reading the small picture stretches it between its pixels: both
	// spread what they touch (by (by² - 1) / 12 and by² / 6), and the bell curve is that much narrower.
	const left = by === 1 ? sigma : Math.sqrt(Math.max(sigma * sigma - (by * by - 1) / 12 - (by * by) / 6, 0.01)) / by;
	const reach = Math.min(32, Math.ceil(left * 3));
	stage.set(0, 1 / from.width, 0, left, reach);
	stage.set(1, open ? 1 : 0);
	const across = stage.to(E.blur, from.width, from.height, from);
	if (from !== input) stage.give(from);
	stage.set(0, 0, 1 / across.height, left, reach);
	stage.set(1, open ? 1 : 0);
	const out = stage.to(E.blur, across.width, across.height, across);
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
			const soft = blurred(stage, input, ((s.radius * env.unit) / env.width) * input.width, false);
			stage.set(0, s.intensity / 50);
			const out = stage.to(E.sharpen, env.width, env.height, input, soft);
			stage.give(soft);
			return out;
		},
	},
	grain: {
		rest: (s) => !(s.intensity > 0),
		run(stage, input, s, env) {
			stage.set(0, s.intensity / 100, Math.max(s.size * env.unit, 1e-3), s.colored ? 1 : 0, Math.floor((env.seconds ?? 0) * 24));
			return stage.to(E.grain, env.width, env.height, input);
		},
	},
	glow: {
		rest: (s) => !(s.intensity > 0),
		run(stage, input, s, env) {
			stage.set(0, s.threshold / 100);
			const lit = stage.to(E.bright, input.width, input.height, input);
			const soft = blurred(stage, lit, ((s.radius * env.unit) / env.width) * input.width, env.open);
			stage.give(lit);
			stage.set(0, s.intensity / 50);
			const out = stage.to(E.glow, env.width, env.height, input, soft);
			stage.give(soft);
			return out;
		},
	},
	zoom: {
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
		rest: (s) => !(s.intensity > 0) && !(s.wear > 0),
		run(stage, input, s, env) {
			stage.set(0, s.intensity / 100, s.wear / 100, Math.floor((env.seconds ?? 0) * 18), env.unit);
			stage.set(1, env.width / env.unit);
			return stage.to(E.film, env.width, env.height, input);
		},
	},
	"rgb-split": {
		rest: (s) => !(s.distance > 0),
		run(stage, input, s, env) {
			const turn = (s.angle * Math.PI) / 180;
			const far = s.distance * env.unit;
			stage.set(0, (Math.cos(turn) * far) / env.width, (Math.sin(turn) * far) / env.height);
			return stage.to(E.split, env.width, env.height, input);
		},
	},
	pixelate: {
		rest: (s) => !(s.size > 1),
		run(stage, input, s, env) {
			// Each block shows the mean of what it covers: first the means of stretches across, then of those down.
			const block = Math.max(s.size * env.unit, 1e-3);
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
	mirror: {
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
			stage.set(1, s.similarity / KEY_BEGIN, s.softness / KEY_RAMP, s.spill / 100, s.showMask ? 1 : 0);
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

/** How many times larger a zoom is now: it gets there slowly at both ends. */
function zoomNow(s, seconds) {
	const most = Math.max(s.amount, 100) / 100;
	if (!(s.ease > 0) || seconds === undefined || seconds === null) return most;
	return 1 + (most - 1) * smooth(Math.min(1, Math.max(0, seconds / s.ease)));
}
