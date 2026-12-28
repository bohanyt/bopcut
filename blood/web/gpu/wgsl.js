// Every shader of the drawer, as text. Where each formula comes from is in README.md.
//
// One layout for all passes: sixty-four vectors of numbers, two samplers and four pictures. A pass that needs
// fewer pictures leaves the others alone. Colours are sRGB values, multiplied by their opacity.

export const HEAD = /* wgsl */ `
struct Numbers { v: array<vec4f, 64> }
@group(0) @binding(0) var<uniform> P: Numbers;
@group(0) @binding(1) var soft: sampler;
@group(0) @binding(2) var exact: sampler;
@group(1) @binding(0) var A: texture_2d<f32>;
@group(1) @binding(1) var B: texture_2d<f32>;
@group(1) @binding(2) var C: texture_2d<f32>;
@group(1) @binding(3) var D: texture_2d<f32>;

struct Corner { @builtin(position) at: vec4f, @location(0) uv: vec2f }

@vertex fn whole(@builtin(vertex_index) i: u32) -> Corner {
	let unit = vec2f(f32(i & 1u), f32(i >> 1u));
	return Corner(vec4f(unit.x * 2 - 1, 1 - unit.y * 2, 0, 1), unit);
}

fn straight(c: vec4f) -> vec3f { if (c.a <= 0.0) { return vec3f(0); } return c.rgb / c.a; }
fn multiplied(rgb: vec3f, a: f32) -> vec4f { return vec4f(clamp(rgb, vec3f(0), vec3f(1)) * a, a); }
fn inside(uv: vec2f) -> f32 { return f32(uv.x >= 0 && uv.x <= 1 && uv.y >= 0 && uv.y <= 1); }
/// A picture that is see-through past its edges.
fn open(t: texture_2d<f32>, uv: vec2f) -> vec4f { return textureSampleLevel(t, soft, uv, 0) * inside(uv); }
`;

/// The one colour conversion: luma and two colour differences, by the weights of Rec. 709.
export const COLOR = /* wgsl */ `
const LUMA = vec3f(0.2126, 0.7152, 0.0722);
fn luma(c: vec3f) -> f32 { return dot(c, LUMA); }
fn to_ycc(c: vec3f) -> vec3f { let y = luma(c); return vec3f(y, (c.b - y) / 1.8556, (c.r - y) / 1.5748); }
fn from_ycc(k: vec3f) -> vec3f {
	let r = k.x + 1.5748 * k.z;
	let b = k.x + 1.8556 * k.y;
	return vec3f(r, (k.x - LUMA.r * r - LUMA.b * b) / LUMA.g, b);
}
`;

/// A number from 0 to 1 for a whole-numbered place: the same on every graphics card, since it only uses
/// whole-number sums and shifts.
export const NOISE = /* wgsl */ `
fn mixed(a: u32, b: u32, c: u32) -> f32 {
	var h = (a * 0x27d4eb2du) ^ (b * 0x165667b1u) ^ (c * 0x9e3779b9u);
	h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
	h = (h ^ (h >> 12u)) * 0x297a2d39u;
	h = h ^ (h >> 15u);
	return f32(h >> 8u) / 16777216.0;
}
fn mixed2(at: vec2f, c: u32) -> f32 { return mixed(u32(i32(floor(at.x)) + 32768), u32(i32(floor(at.y)) + 32768), c); }
/// The same, smooth between whole places.
fn cloud(at: vec2f, c: u32) -> f32 {
	let f = fract(at);
	let s = f * f * (3 - 2 * f);
	let a = mix(mixed2(at, c), mixed2(at + vec2f(1, 0), c), s.x);
	let b = mix(mixed2(at + vec2f(0, 1), c), mixed2(at + vec2f(1, 1), c), s.x);
	return mix(a, b, s.y);
}
`;

export const BLEND_MODES = [
	"normal",
	"multiply",
	"screen",
	"overlay",
	"darken",
	"lighten",
	"color-dodge",
	"color-burn",
	"hard-light",
	"soft-light",
	"difference",
	"exclusion",
	"hue",
	"saturation",
	"color",
	"luminosity",
	"plus-lighter",
];

/// The one blend function: the modes of the W3C's "Compositing and Blending Level 1", and "plus-lighter" of its level 2.
export const BLEND = /* wgsl */ `
/// The four modes that trade hue, saturation and light (W3C Compositing and Blending 1, non-separable modes).
/// The light of a colour, with that standard's weights.
const LIGHT = vec3f(0.3, 0.59, 0.11);
/// A colour brought to another light: every part moves by the same amount, and where that leaves the
/// range from 0 to 1, all parts are pulled towards the light until they fit.
fn lit(color: vec3f, light: f32) -> vec3f {
	let moved = color + (light - dot(color, LIGHT));
	let least = min(moved.r, min(moved.g, moved.b));
	let most = max(moved.r, max(moved.g, moved.b));
	var keep = 1.0;
	if (least < 0.0) { keep *= light / (light - least); }
	if (most > 1.0) { keep *= (1.0 - light) / (most - light); }
	return light + (moved - light) * keep;
}
/// How far the largest part of a colour is from its smallest.
fn spread_of(color: vec3f) -> f32 {
	return max(color.r, max(color.g, color.b)) - min(color.r, min(color.g, color.b));
}
/// The colour with its smallest part at 0 and its largest at the width asked for; grey has no spread to stretch.
fn spread_to(color: vec3f, wide: f32) -> vec3f {
	let had = spread_of(color);
	if (had <= 0.0) { return vec3f(0); }
	return (color - min(color.r, min(color.g, color.b))) * (wide / had);
}
fn hard_light(b: vec3f, s: vec3f) -> vec3f {
	return select(b + (2 * s - 1) - b * (2 * s - 1), b * 2 * s, s <= vec3f(0.5));
}
fn blend_colors(mode: i32, b: vec3f, s: vec3f) -> vec3f {
	switch mode {
		case 1 { return b * s; }
		case 2 { return b + s - b * s; }
		case 3 { return hard_light(s, b); }
		case 4 { return min(b, s); }
		case 5 { return max(b, s); }
		case 6 { return select(select(min(vec3f(1), b / (1 - s)), vec3f(1), s >= vec3f(1)), vec3f(0), b <= vec3f(0)); }
		case 7 { return select(select(1 - min(vec3f(1), (1 - b) / s), vec3f(0), s <= vec3f(0)), vec3f(1), b >= vec3f(1)); }
		case 8 { return hard_light(b, s); }
		case 9 {
			let d = select(sqrt(b), ((16 * b - 12) * b + 4) * b, b <= vec3f(0.25));
			return select(b + (2 * s - 1) * (d - b), b - (1 - 2 * s) * b * (1 - b), s <= vec3f(0.5));
		}
		case 10 { return abs(b - s); }
		case 11 { return b + s - 2 * b * s; }
		case 12 { return lit(spread_to(s, spread_of(b)), dot(b, LIGHT)); }
		case 13 { return lit(spread_to(b, spread_of(s)), dot(b, LIGHT)); }
		case 14 { return lit(s, dot(b, LIGHT)); }
		case 15 { return lit(b, dot(s, LIGHT)); }
		default { return s; }
	}
}
/// \`over\` on \`under\`, both multiplied by their opacity.
fn blended(mode: i32, under: vec4f, over: vec4f) -> vec4f {
	if (mode == 16) { return min(under + over, vec4f(1)); }
	let both = blend_colors(mode, straight(under), straight(over));
	let rgb = over.rgb * (1 - under.a) + under.rgb * (1 - over.a) + under.a * over.a * clamp(both, vec3f(0), vec3f(1));
	return vec4f(rgb, over.a + under.a - over.a * under.a);
}
`;

/// Putting a layer on the canvas.
///   v0  its middle and half its size, in pixels of the target
///   v1  cosine and sine of its turn; 1 or -1 for mirrored across and down
///   v2  the target's size; opacity; blend mode
///   v3  the part of A that shows: left, top, width, height, from 0 to 1
///   v4  samples a side; 1 when A is not multiplied by its opacity; 1 for soft edges; 1 to show the colour v5
const PLACE = /* wgsl */ `
struct Placed { @builtin(position) at: vec4f, @location(0) local: vec2f }
@vertex fn placed(@builtin(vertex_index) i: u32) -> Placed {
	let unit = vec2f(f32(i & 1u), f32(i >> 1u)) * 2 - 1;
	let local = unit * (P.v[0].zw + P.v[4].z);
	let turned = vec2f(local.x * P.v[1].x - local.y * P.v[1].y, local.x * P.v[1].y + local.y * P.v[1].x);
	let at = P.v[0].xy + turned;
	return Placed(vec4f(at.x / P.v[2].x * 2 - 1, 1 - at.y / P.v[2].y * 2, 0, 1), local);
}
fn layer_color(local: vec2f) -> vec4f {
	let half = P.v[0].zw;
	var cover = 1.0;
	if (P.v[4].z > 0) {
		let c = clamp(half - abs(local) + 0.5, vec2f(0), vec2f(1));
		cover = c.x * c.y;
	}
	if (P.v[4].w > 0) { return P.v[5] * (P.v[2].z * cover); }
	let part = P.v[3];
	let unit = clamp(local * P.v[1].zw / (2 * half) + 0.5, vec2f(0), vec2f(1));
	let n = i32(P.v[4].x);
	let reach = part.zw / (2 * half);
	let inset = min(0.5 / vec2f(textureDimensions(A)), part.zw / 2);
	var sum = vec4f(0);
	for (var j = 0; j < n; j++) {
		for (var i = 0; i < n; i++) {
			let off = (vec2f(f32(i), f32(j)) + 0.5) / f32(n) - 0.5;
			// Not past the middle of the crop's outermost pixels: what lies outside the crop does not shine in.
			let uv = clamp(part.xy + unit * part.zw + off * reach, part.xy + inset, part.xy + part.zw - inset);
			var c = textureSampleLevel(A, soft, uv, 0);
			if (P.v[4].y > 0) { c = vec4f(c.rgb * c.a, c.a); }
			sum += c;
		}
	}
	return sum / f32(n * n) * (P.v[2].z * cover);
}
@fragment fn place(in: Placed) -> @location(0) vec4f { return layer_color(in.local); }
@fragment fn place_blend(in: Placed) -> @location(0) vec4f {
	return blended(i32(P.v[2].w), textureLoad(B, vec2i(in.at.xy), 0), layer_color(in.local));
}
`;

/// The same picture again, moved, scaled or faded.
///   v0  scale and offset of the place A is read at
///   v1  1 when A is not multiplied by its opacity; 1 when A is see-through past its edges; times this
const COPY = /* wgsl */ `
@fragment fn copy(in: Corner) -> @location(0) vec4f {
	let uv = in.uv * P.v[0].xy + P.v[0].zw;
	var c = textureSampleLevel(A, soft, uv, 0);
	if (P.v[1].x > 0) { c = vec4f(c.rgb * c.a, c.a); }
	if (P.v[1].y > 0) { c *= inside(uv); }
	return c * P.v[1].z;
}
/// B over A, by B's blend mode v0.x and opacity v0.y.
@fragment fn join(in: Corner) -> @location(0) vec4f {
	return blended(i32(P.v[0].x), textureLoad(A, vec2i(in.at.xy), 0), textureSampleLevel(B, soft, in.uv, 0) * P.v[0].y);
}
`;

/// The one blur: a bell curve along one line. Two taps are read as one, between them.
///   v0  the step of one pixel of A; sigma in pixels; how many pixels to each side
///   v1  1 when A is see-through past its edges, 0 when its edge goes on
const BLUR = /* wgsl */ `
fn bell(x: f32, sigma: f32) -> f32 { return exp(-0.5 * x * x / (sigma * sigma)); }
fn tap(uv: vec2f) -> vec4f {
	if (P.v[1].x > 0) { return open(A, uv); }
	return textureSampleLevel(A, soft, uv, 0);
}
@fragment fn blur(in: Corner) -> @location(0) vec4f {
	let sigma = P.v[0].z;
	let reach = i32(P.v[0].w);
	var sum = tap(in.uv);
	var weights = 1.0;
	for (var i = 1; i <= reach; i += 2) {
		let a = bell(f32(i), sigma);
		let b = select(0.0, bell(f32(i + 1), sigma), i + 1 <= reach);
		let at = (f32(i) * a + f32(i + 1) * b) / (a + b);
		sum += (tap(in.uv + P.v[0].xy * at) + tap(in.uv - P.v[0].xy * at)) * (a + b);
		weights += 2 * (a + b);
	}
	return sum / weights;
}
`;

/// The one distance field, by jump flooding (Rong and Tan, 2006). A pixel remembers how far, across and down,
/// the nearest pixel inside the shape is (red, green) and the nearest one outside (blue, alpha).
///   seed   v0.x  the opacity from which a pixel is inside
///   flood  v0.x  the length of the jump in pixels
const FIELD = /* wgsl */ `
const FAR = 30000.0;
@fragment fn seed(in: Corner) -> @location(0) vec4f {
	let a = textureLoad(A, vec2i(in.at.xy), 0).a;
	let is_in = a >= P.v[0].x;
	return vec4f(select(vec2f(FAR), vec2f(0), is_in), select(vec2f(0), vec2f(FAR), is_in));
}
@fragment fn flood(in: Corner) -> @location(0) vec4f {
	let size = vec2i(textureDimensions(A));
	let here = vec2i(in.at.xy);
	let jump = i32(P.v[0].x);
	var best = textureLoad(A, here, 0);
	var d_in = dot(best.xy, best.xy);
	var d_out = dot(best.zw, best.zw);
	for (var j = -1; j <= 1; j++) {
		for (var i = -1; i <= 1; i++) {
			let hop = vec2i(i, j) * jump;
			let at = here + hop;
			if ((i == 0 && j == 0) || at.x < 0 || at.y < 0 || at.x >= size.x || at.y >= size.y) { continue; }
			let there = textureLoad(A, at, 0);
			let a = there.xy + vec2f(hop);
			let b = there.zw + vec2f(hop);
			if (there.x < FAR * 0.5 && dot(a, a) < d_in) { d_in = dot(a, a); best = vec4f(a, best.zw); }
			if (there.z < FAR * 0.5 && dot(b, b) < d_out) { d_out = dot(b, b); best = vec4f(best.xy, b); }
		}
	}
	return best;
}
/// Pixels to the edge of the shape: below 0 inside. \`shape\` is the picture the field was made of, whose
/// opacity at the edge pixel says where in that pixel the edge is.
fn field_distance(field: texture_2d<f32>, shape: texture_2d<f32>, at: vec2i) -> f32 {
	let own = textureLoad(shape, at, 0).a;
	// A pixel the edge runs through knows best itself.
	if (own > 0.0 && own < 1.0) { return 0.5 - own; }
	let f = textureLoad(field, at, 0);
	if (own <= 0.0) { return length(f.xy) + 0.5 - textureLoad(shape, at + vec2i(round(f.xy)), 0).a; }
	return 0.5 - textureLoad(shape, at + vec2i(round(f.zw)), 0).a - length(f.zw);
}
/// The same for a shape whose opacity falls off slowly: its edge is where the opacity is \`edge\`, found on the
/// line between the nearest pixel on the other side and the one before it.
fn contour_distance(field: texture_2d<f32>, shape: texture_2d<f32>, at: vec2i, edge: f32) -> f32 {
	let own = textureLoad(shape, at, 0).a;
	let f = textureLoad(field, at, 0);
	let is_in = own >= edge;
	let hop = select(f.xy, f.zw, is_in);
	let far = length(hop);
	if (far >= FAR * 0.5) { return select(FAR, -FAR, is_in); }
	let there = at + vec2i(round(hop));
	let before = at + vec2i(round(hop * (1 - 1 / max(far, 1.0))));
	let a = textureLoad(shape, there, 0).a;
	let b = textureLoad(shape, before, 0).a;
	let part = clamp((a - edge) / select(a - b, 1.0, abs(a - b) < 1e-4), 0.0, 1.0);
	let d = far - part * length(vec2f(there - before));
	return select(d, -d, is_in);
}
/// The distance of each pixel of the field A to the edge of the shape B, in red, to read between pixels.
@fragment fn spread(in: Corner) -> @location(0) vec4f {
	return vec4f(field_distance(A, B, vec2i(in.at.xy)), 0, 0, 1);
}
`;

/// Masks. A is the layer. For each mask four vectors from v4 on:
///   m0  its middle from the layer's middle, and half its size, in pixels of A
///   m1  cosine and sine of its turn; the width of its soft edge in pixels; its shape
///   m2  0 adds, 1 takes away, 2 keeps what both have; 1 when it keeps the outside; line width; where the line is
///   m3  the colour of the line, multiplied by its opacity
/// v0 is the size of A in pixels and the number of masks. A shape from 7 on is a drawn one, in B, C or D.
const MASK = /* wgsl */ `
fn box_distance(p: vec2f, half: vec2f) -> f32 {
	let q = abs(p) - half;
	return length(max(q, vec2f(0))) + min(max(q.x, q.y), 0.0);
}
fn ellipse_distance(p: vec2f, half: vec2f) -> f32 {
	// Exact on the axes and near the edge: the level set divided by the length of its slope.
	let h = max(half, vec2f(1e-4));
	let k = length(p / h);
	if (k < 1e-5) { return -min(h.x, h.y); }
	return (k - 1) * k / length(p / (h * h));
}
/// The distance to a closed line of straight pieces through \`n\` points of the table SHAPES from \`first\` on,
/// scaled to the box.
fn outline_distance(p: vec2f, half: vec2f, first: i32, n: i32) -> f32 {
	var d = 1e12;
	var is_in = false;
	var a = SHAPES[first + n - 1] * half;
	for (var i = 0; i < n; i++) {
		let b = SHAPES[first + i] * half;
		let e = b - a;
		let w = p - a;
		let q = w - e * clamp(dot(w, e) / max(dot(e, e), 1e-12), 0.0, 1.0);
		d = min(d, dot(q, q));
		if ((a.y > p.y) != (b.y > p.y) && p.x < a.x + e.x * (p.y - a.y) / e.y) { is_in = !is_in; }
		a = b;
	}
	return select(sqrt(d), -sqrt(d), is_in);
}
/// A drawn shape: its picture covers the box and holds the distance in its own pixels. The last number is the width of
/// the box in pixels of the layer.
fn drawn_distance(which: i32, uv: vec2f, wide: f32) -> f32 {
	if (which == 0) { return textureSampleLevel(B, soft, uv, 0).r * wide / f32(textureDimensions(B).x); }
	if (which == 1) { return textureSampleLevel(C, soft, uv, 0).r * wide / f32(textureDimensions(C).x); }
	return textureSampleLevel(D, soft, uv, 0).r * wide / f32(textureDimensions(D).x);
}
fn mask_distance(kind: i32, p: vec2f, half: vec2f) -> f32 {
	switch kind {
		case 0 { return box_distance(p, half); }
		case 1 { return ellipse_distance(p, half); }
		case 2 { return (abs(p.x) * half.y + abs(p.y) * half.x - half.x * half.y) / max(length(half), 1e-5); }
		case 3 { return outline_distance(p, half, STAR_AT, STAR_N); }
		case 4 { return outline_distance(p, half, HEART_AT, HEART_N); }
		case 5 { return -p.x; }
		case 6 { return box_distance(p, half); }
		default {
			// Past the edge of its picture nothing is inside: there it goes on by the distance to the box.
			let uv = clamp(p / (2 * half) + 0.5, vec2f(0), vec2f(1));
			return drawn_distance(kind - 7, uv, 2 * half.x) + max(box_distance(p, half), 0.0);
		}
	}
}
/// Bars: a box as wide as the layer. An end is an edge only where it lies inside the layer; on the layer's own
/// border it is none, so bars straight across are soft along their length and whole up to the layer's sides.
///   middle  the mask's middle from the layer's, turn  cosine and sine of its turn, layer  the layer's size
fn bars_distance(p: vec2f, half: vec2f, middle: vec2f, turn: vec2f, layer: vec2f) -> f32 {
	let end = vec2f(select(-half.x, half.x, p.x >= 0), clamp(p.y, -half.y, half.y));
	let there = vec2f(end.x * turn.x - end.y * turn.y, end.x * turn.y + end.y * turn.x) + middle;
	if (any(abs(there) >= layer * 0.5 - 0.5)) { return abs(p.y) - half.y; }
	return box_distance(p, half);
}
///   v0  the picture's size, how many masks    v1  the layer's size
///   v4 + 4k  a mask: middle, half size | cosine, sine, soft edge, kind | mode, inverted, line, line's side | line's colour
@fragment fn mask(in: Corner) -> @location(0) vec4f {
	let size = P.v[0].xy;
	let at = in.uv * size - size * 0.5;
	let n = i32(P.v[0].z);
	var keep = 1.0;
	var lines = vec4f(0);
	for (var k = 0; k < n; k++) {
		let m0 = P.v[4 + 4 * k];
		let m1 = P.v[5 + 4 * k];
		let m2 = P.v[6 + 4 * k];
		let m3 = P.v[7 + 4 * k];
		let q = at - m0.xy;
		let p = vec2f(q.x * m1.x + q.y * m1.y, q.y * m1.x - q.x * m1.y);
		var d = mask_distance(i32(m1.w), p, m0.zw);
		if (i32(m1.w) == 6) { d = bars_distance(p, m0.zw, m0.xy, m1.xy, P.v[1].xy); }
		var cover = clamp(0.5 - d, 0.0, 1.0);
		// A soft edge is as wide as m1.z, half of it on each side of the edge. Only a split fades in a straight line.
		if (m1.z > 0) { cover = select(feathered(d, m1.z), clamp(0.5 - d / m1.z, 0.0, 1.0), i32(m1.w) == 5); }
		if (m2.y > 0) { cover = 1 - cover; }
		if (k == 0) { keep = select(cover, 1 - cover, m2.x == 1); }
		else if (m2.x == 0) { keep = keep + cover - keep * cover; }
		else if (m2.x == 1) { keep = keep * (1 - cover); }
		else { keep = keep * cover; }
		if (m2.z > 0) {
			let middle = d - m2.w * m2.z * 0.5;
			let stroke = clamp(m2.z * 0.5 + 0.5 - abs(middle), 0.0, 1.0);
			lines = m3 * stroke + lines * (1 - m3.a * stroke);
		}
	}
	let c = textureSampleLevel(A, soft, in.uv, 0) * keep;
	return lines + c * (1 - lines.a);
}
`;

/// Colour changes that read one pixel and write one. All work on the colour without its opacity.
const TONE = /* wgsl */ `
///   v0  brightness, contrast, saturation: each -1 to 1
///   v1  temperature, tint: each -1 to 1
@fragment fn adjust(in: Corner) -> @location(0) vec4f {
	let src = textureSampleLevel(A, soft, in.uv, 0);
	var c = straight(src);
	c = adjusted(c, P.v[0].xyz, P.v[1].xy);
	return multiplied(c, src.a);
}
/// B is a strip of 256 colours: what each value of red, green and blue becomes.
@fragment fn table(in: Corner) -> @location(0) vec4f {
	let src = textureSampleLevel(A, soft, in.uv, 0);
	let c = clamp(straight(src), vec3f(0), vec3f(1)) * (255.0 / 256.0) + 0.5 / 256.0;
	let out = vec3f(
		textureSampleLevel(B, soft, vec2f(c.r, 0.5), 0).r,
		textureSampleLevel(B, soft, vec2f(c.g, 0.5), 0).g,
		textureSampleLevel(B, soft, vec2f(c.b, 0.5), 0).b);
	return multiplied(mix(straight(src), out, P.v[0].x), src.a);
}
/// B is a cube of colours laid out as slices side by side: red across a slice, green down, blue from slice to
/// slice. v0.x is the strength, v0.y the steps a side; v1 and v2 the lowest and highest colour it knows.
@fragment fn cube(in: Corner) -> @location(0) vec4f {
	let src = textureSampleLevel(A, soft, in.uv, 0);
	let n = P.v[0].y;
	let c = clamp((straight(src) - P.v[1].rgb) / (P.v[2].rgb - P.v[1].rgb), vec3f(0), vec3f(1)) * (n - 1);
	let lower = min(floor(c.b), n - 2);
	let x = (c.r + 0.5) / (n * n);
	let y = (c.g + 0.5) / n;
	let a = textureSampleLevel(B, soft, vec2f(x + lower / n, y), 0).rgb;
	let b = textureSampleLevel(B, soft, vec2f(x + (lower + 1) / n, y), 0).rgb;
	return multiplied(mix(straight(src), mix(a, b, c.b - lower), P.v[0].x), src.a);
}
///   v0  how much of the colour goes, 0 to 1; contrast -1 to 1
@fragment fn grey(in: Corner) -> @location(0) vec4f {
	let src = textureSampleLevel(A, soft, in.uv, 0);
	let c = straight(src);
	return multiplied(greyed(c, P.v[0].x, P.v[0].y), src.a);
}
`;

export const SHADERS = { PLACE, COPY, BLUR, FIELD, MASK, TONE };
