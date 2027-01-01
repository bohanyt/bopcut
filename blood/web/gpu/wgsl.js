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
fn lowycc(k: vec3f) -> vec3f {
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

/// The one blend function: the modes of the W3C's "Compositing and Blending Level 1", and "plus-lighter", which adds two
/// colours up to white and is mixed in by its opacity as the others are.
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
		case 16 { return min(b + s, vec3f(1)); }
		default { return s; }
	}
}
/// \`over\` on \`under\`, both multiplied by their opacity.
fn blended(mode: i32, under: vec4f, over: vec4f) -> vec4f {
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
///   v6  how A is moved before that part of it is taken: cosine and sine of its turn, both by 1 / its size, and the way
///       it goes across and down. Both 0 when it stays
///   v7  the whole picture in A, which it turns about and whose shares v6 counts in
///   v8  what of A there is: past its edges is nothing. v7 and v8 as v3
const PLACE = /* wgsl */ `
struct Placed { @builtin(position) at: vec4f, @location(0) local: vec2f }
@vertex fn placed(@builtin(vertex_index) i: u32) -> Placed {
	let unit = vec2f(f32(i & 1u), f32(i >> 1u)) * 2 - 1;
	let local = unit * (P.v[0].zw + P.v[4].z);
	let turned = vec2f(local.x * P.v[1].x - local.y * P.v[1].y, local.x * P.v[1].y + local.y * P.v[1].x);
	let at = P.v[0].xy + turned;
	return Placed(vec4f(at.x / P.v[2].x * 2 - 1, 1 - at.y / P.v[2].y * 2, 0, 1), local);
}
/// A between its pixels by the Catmull-Rom curve: a straight line would soften the picture more and less from one frame to
/// the next, as it moves by parts of a pixel. Each two middle ones of the four across are read as one tap.
fn read_sharp(uv: vec2f, low: vec2f, high: vec2f) -> vec4f {
	let size = vec2f(textureDimensions(A));
	let at = uv * size;
	let middle = floor(at - 0.5) + 0.5;
	let t = at - middle;
	let w0 = t * (-0.5 + t * (1 - 0.5 * t));
	let w1 = 1 + t * t * (1.5 * t - 2.5);
	let w2 = t * (0.5 + t * (2 - 1.5 * t));
	let w3 = t * t * (0.5 * t - 0.5);
	var places = array<vec2f, 3>(middle - 1, middle + w2 / (w1 + w2), middle + 2);
	var weights = array<vec2f, 3>(w0, w1 + w2, w3);
	var sum = vec4f(0);
	for (var j = 0; j < 3; j++) {
		for (var i = 0; i < 3; i++) {
			let place = clamp(vec2f(places[i].x, places[j].y) / size, low, high);
			sum += textureSampleLevel(A, soft, place, 0) * weights[i].x * weights[j].y;
		}
	}
	let a = clamp(sum.a, 0.0, 1.0);
	return vec4f(clamp(sum.rgb, vec3f(0), vec3f(a)), a);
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
	var reach = part.zw / (2 * half);
	var low = part.xy;
	var size = part.zw;
	var middle = part.xy + unit * part.zw;
	let moved = P.v[6];
	let is_moved = any(moved.xy != vec2f(0));
	if (is_moved) {
		// Pixels of the target, about the middle of the whole picture.
		let about = P.v[7].xy + P.v[7].zw / 2;
		let d = (middle - about - moved.zw * P.v[7].zw) / reach;
		let back = vec2f(d.x * moved.x + d.y * moved.y, d.y * moved.x - d.x * moved.y);
		middle = about + back * reach;
		low = P.v[8].xy;
		size = P.v[8].zw;
		let less = length(moved.xy);
		let c = clamp(min(middle - low, low + size - middle) / (reach * less) + 0.5, vec2f(0), vec2f(1));
		cover *= c.x * c.y;
		reach *= less;
	}
	let inset = min(0.5 / vec2f(textureDimensions(A)), size / 2);
	var sum = vec4f(0);
	for (var j = 0; j < n; j++) {
		for (var i = 0; i < n; i++) {
			let off = (vec2f(f32(i), f32(j)) + 0.5) / f32(n) - 0.5;
			// Not past the middle of the crop's outermost pixels: what lies outside the crop does not shine in.
			let uv = clamp(middle + off * reach, low + inset, low + size - inset);
			var c = vec4f(0);
			if (is_moved && n == 1) { c = read_sharp(uv, low + inset, low + size - inset); } else { c = textureSampleLevel(A, soft, uv, 0); }
			if (P.v[4].y > 0) { c = vec4f(c.rgb * c.a, c.a); }
			sum += c;
		}
	}
	return sum / f32(n * n) * (P.v[2].z * cover);
}
/// Where a pixel lies in the layer's own frame, worked out from the pixel itself: what the card hands on from
/// the corners is exact to a part of a pixel only, and the share of an edge pixel would be off by as much.
fn local_of(at: vec2f) -> vec2f {
	let d = at - P.v[0].xy;
	return vec2f(d.x * P.v[1].x + d.y * P.v[1].y, d.y * P.v[1].x - d.x * P.v[1].y);
}
@fragment fn place(in: Placed) -> @location(0) vec4f { return layer_color(local_of(in.at.xy)); }
@fragment fn place_blend(in: Placed) -> @location(0) vec4f {
	return blended(i32(P.v[2].w), textureLoad(B, vec2i(in.at.xy), 0), layer_color(local_of(in.at.xy)));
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
///   v2  the part of A that is blurred: its size and its corner, as shares of A
const BLUR = /* wgsl */ `
fn bell(x: f32, sigma: f32) -> f32 { return exp(-0.5 * x * x / (sigma * sigma)); }
fn tap(uv: vec2f) -> vec4f {
	if (P.v[1].x > 0) { return open(A, uv); }
	return textureSampleLevel(A, soft, uv, 0);
}
@fragment fn blur(in: Corner) -> @location(0) vec4f {
	let sigma = P.v[0].z;
	let reach = i32(P.v[0].w);
	let uv = in.uv * P.v[2].xy + P.v[2].zw;
	var sum = tap(uv);
	var weights = 1.0;
	for (var i = 1; i <= reach; i += 2) {
		let a = bell(f32(i), sigma);
		let b = select(0.0, bell(f32(i + 1), sigma), i + 1 <= reach);
		let at = (f32(i) * a + f32(i + 1) * b) / (a + b);
		sum += (tap(uv + P.v[0].xy * at) + tap(uv - P.v[0].xy * at)) * (a + b);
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
	// The nearest point n of the ellipse has the line from it to the point upright on the ellipse:
	// point - n = m * (n.x / a², n.y / b²) for one number m, so n = (a² x / (a² + m), b² y / (b² + m)), and m is
	// where that n lies on the ellipse. With a the longer half axis, what is left of the ellipse's equation falls
	// steadily for m above -b²: halved, then made exact by Newton's steps, which come from the left.
	let h = max(half, vec2f(1e-4));
	let turned = h.x < h.y;
	let a = select(h.x, h.y, turned);
	let b = select(h.y, h.x, turned);
	let x = abs(select(p.x, p.y, turned));
	let y = max(abs(select(p.y, p.x, turned)), 1e-4 * b);
	var lo = b * y - b * b;
	var hi = length(vec2f(a * x, b * y)) - b * b;
	for (var i = 0; i < 12; i++) {
		let m = (lo + hi) * 0.5;
		let u = a * x / (a * a + m);
		let v = b * y / (b * b + m);
		if (u * u + v * v > 1) { lo = m; } else { hi = m; }
	}
	var m = lo;
	for (var i = 0; i < 3; i++) {
		let u = a * x / (a * a + m);
		let v = b * y / (b * b + m);
		m += (u * u + v * v - 1) / (2 * (u * u / (a * a + m) + v * v / (b * b + m)));
	}
	let far = length(vec2f(x - a * a * x / (a * a + m), y - b * b * y / (b * b + m)));
	return select(far, -far, dot(p / h, p / h) < 1);
}
/// The distance to a closed line of straight pieces through \`n\` points of the table SHAPES from \`first\` on,
/// scaled to the box.
///
/// When pointed, a corner counts as the two straight lines that meet in it, not as a point: outside a corner
/// that points outward the distance is the larger of the distances to those lines, inside one that points
/// inward the smaller. A line drawn by this distance has pointed corners (a miter join), a soft edge by the
/// plain one has round ones.
fn outline_distance(p: vec2f, half: vec2f, first: i32, n: i32, pointed: bool) -> f32 {
	var d = 1e12;
	var is_in = false;
	var corner = -1;
	var area = 0.0;
	var a = SHAPES[first + n - 1] * half;
	for (var i = 0; i < n; i++) {
		let b = SHAPES[first + i] * half;
		let e = b - a;
		let w = p - a;
		let t = dot(w, e) / max(dot(e, e), 1e-12);
		let q = w - e * clamp(t, 0.0, 1.0);
		if (dot(q, q) < d) {
			d = dot(q, q);
			// The corner the nearest place is: the piece's first point, its last, or none.
			corner = select(select(-1, i, t >= 1), (i + n - 1) % n, t <= 0);
		}
		if ((a.y > p.y) != (b.y > p.y) && p.x < a.x + e.x * (p.y - a.y) / e.y) { is_in = !is_in; }
		area += a.x * b.y - a.y * b.x;
		a = b;
	}
	let plain = select(sqrt(d), -sqrt(d), is_in);
	if (!pointed || corner < 0) { return plain; }
	// The two lines through that corner; their distances count as above 0 on the outer side.
	let at = SHAPES[first + corner] * half;
	let before = normalize(at - SHAPES[first + (corner + n - 1) % n] * half);
	let after = normalize(SHAPES[first + (corner + 1) % n] * half - at);
	let side = select(1.0, -1.0, area > 0);
	let w = p - at;
	let one = side * (before.x * w.y - before.y * w.x);
	let two = side * (after.x * w.y - after.y * w.x);
	if (!is_in && one >= 0 && two >= 0) { return max(one, two); }
	if (is_in && one <= 0 && two <= 0) { return min(one, two); }
	return plain;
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
		case 3 { return outline_distance(p, half, STAR_AT, STAR_N, false); }
		case 4 { return outline_distance(p, half, HEART_AT, HEART_N, false); }
		case 5 { return -p.x; }
		case 6 { return box_distance(p, half); }
		default {
			// Past the edge of its picture nothing is inside: there it goes on by the distance to the box.
			let uv = clamp(p / (2 * half) + 0.5, vec2f(0), vec2f(1));
			return drawn_distance(kind - 7, uv, 2 * half.x) + max(box_distance(p, half), 0.0);
		}
	}
}
/// The distance a line along the shape is drawn by: the plain distance of the shape, but with pointed corners.
fn line_distance(kind: i32, p: vec2f, half: vec2f, plain: f32) -> f32 {
	switch kind {
		case 0 { let q = abs(p) - half; return max(q.x, q.y); }
		case 3 { return outline_distance(p, half, STAR_AT, STAR_N, true); }
		case 4 { return outline_distance(p, half, HEART_AT, HEART_N, true); }
		default { return plain; }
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
///   v2  how the layer lies in the picture: cosine and sine of its turn, pixels of it for one of the picture across and
///       down, below 0 where it is mirrored    v3  its middle; 1 where the picture shows more than the layer
///   v4 + 4k  a mask: middle, half size | cosine, sine, soft edge, kind | mode, inverted, line, line's side | line's colour
@fragment fn mask(in: Corner) -> @location(0) vec4f {
	let size = P.v[0].xy;
	let lay = in.uv * size - P.v[3].xy;
	let at = vec2f(lay.x * P.v[2].x + lay.y * P.v[2].y, lay.y * P.v[2].x - lay.x * P.v[2].y) * P.v[2].zw;
	// A shape ends with the layer, also where an effect went on past it.
	let past = abs(at) - P.v[1].xy * 0.5;
	let within = select(1.0, clamp(0.5 - max(past.x, past.y), 0.0, 1.0), P.v[3].z > 0);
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
		cover *= within;
		if (m2.y > 0) { cover = 1 - cover; }
		if (k == 0) { keep = select(cover, 1 - cover, m2.x == 1); }
		else if (m2.x == 0) { keep = keep + cover - keep * cover; }
		else if (m2.x == 1) { keep = keep * (1 - cover); }
		else { keep = keep * cover; }
		if (m2.z > 0) {
			let middle = line_distance(i32(m1.w), p, m0.zw, d) - m2.w * m2.z * 0.5;
			let stroke = clamp(m2.z * 0.5 + 0.5 - abs(middle), 0.0, 1.0) * within;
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
