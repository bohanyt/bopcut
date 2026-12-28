// Draws texts and pictures out of the atlas, and puts a level of shapes over what is there.
// Colours are premultiplied and stay in sRGB, as the browser blends text on a page.

struct Screen { size: vec2f, atlas: vec2f }

@group(0) @binding(0) var<uniform> screen: Screen;
@group(0) @binding(1) var atlas: texture_2d_array<f32>;
@group(0) @binding(2) var sampling: sampler;

struct Item {
	// Left, top, right, bottom: on the screen, in the atlas, and what cuts it. All in pixels.
	@location(0) box: vec4f,
	@location(1) source: vec4f,
	@location(2) clip: vec4f,
	// Corners of the clip: top left, top right, bottom right, bottom left.
	@location(3) radii: vec4f,
	@location(4) layer_alpha: vec2f,
}

struct Pixel {
	@builtin(position) at: vec4f,
	@location(0) source: vec2f,
	@location(1) @interpolate(flat) limits: vec4f,
	@location(2) @interpolate(flat) clip: vec4f,
	@location(3) @interpolate(flat) radii: vec4f,
	@location(4) @interpolate(flat) layer_alpha: vec2f,
}

const CORNERS = array<vec2f, 6>(vec2f(0, 0), vec2f(1, 0), vec2f(0, 1), vec2f(0, 1), vec2f(1, 0), vec2f(1, 1));

@vertex fn item_vs(item: Item, @builtin(vertex_index) index: u32) -> Pixel {
	let corner = CORNERS[index];
	let at = mix(item.box.xy, item.box.zw, corner) / screen.size;
	// Half a pixel inside its place, so that a neighbour never shows.
	let low = min(item.source.xy, item.source.zw) + 0.5;
	let high = max(item.source.xy, item.source.zw) - 0.5;
	return Pixel(
		vec4f(at.x * 2 - 1, 1 - at.y * 2, 0, 1),
		mix(item.source.xy, item.source.zw, corner),
		vec4f(low, high),
		item.clip,
		item.radii,
		item.layer_alpha,
	);
}

@fragment fn item_fs(pixel: Pixel) -> @location(0) vec4f {
	let spot = clamp(pixel.source, pixel.limits.xy, pixel.limits.zw) / screen.atlas;
	let color = textureSampleLevel(atlas, sampling, spot, i32(pixel.layer_alpha.x), 0);
	let middle = (pixel.clip.xy + pixel.clip.zw) / 2;
	let from_middle = pixel.at.xy - middle;
	let side = select(pixel.radii.xw, pixel.radii.yz, from_middle.x > 0);
	let radius = select(side.x, side.y, from_middle.y > 0);
	let q = abs(from_middle) - (pixel.clip.zw - middle) + radius;
	let distance = length(max(q, vec2f(0))) + min(max(q.x, q.y), 0) - radius;
	return color * pixel.layer_alpha.y * clamp(0.5 - distance, 0, 1);
}

@group(0) @binding(3) var shapes: texture_2d<f32>;

@vertex fn shapes_vs(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
	return vec4f(f32(index % 2) * 4 - 1, f32(index / 2) * 4 - 1, 0, 1);
}

@fragment fn shapes_fs(@builtin(position) at: vec4f) -> @location(0) vec4f {
	return textureLoad(shapes, vec2i(at.xy), 0);
}
