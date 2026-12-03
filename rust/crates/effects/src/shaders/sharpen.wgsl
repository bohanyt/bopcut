struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

struct EffectUniforms {
    resolution: vec2f,
    direction: vec2f,
    // Amount (1 adds the detail once more, 2 twice) and the blur's sigma in texels.
    scalars: vec4f,
    extra: vec4f,
}

@group(0) @binding(0) var input_texture: texture_2d<f32>;
@group(0) @binding(1) var input_sampler: sampler;
@group(1) @binding(0) var<uniform> uniforms: EffectUniforms;

const MAX_PAIRS: i32 = 3;

fn gaussian(x: f32, sigma: f32) -> f32 {
    return exp(-(x * x) / (2.0 * sigma * sigma));
}

// Unsharp mask: the detail is the pixel minus a Gaussian blur of its neighbourhood, added back
// `amount` times. The chain holds premultiplied color; the detail is taken on straight color against
// the alpha-weighted average around the pixel, so a clip's transparent edge does not darken it.
@fragment
fn fragment_main(input: VertexOutput) -> @location(0) vec4f {
    let pixel = vec2i(floor(input.position.xy));
    let center = textureLoad(input_texture, pixel, 0);
    if (center.a <= 0.0) {
        return vec4f(0.0, 0.0, 0.0, 0.0);
    }
    let amount = uniforms.scalars.x;
    let sigma = max(uniforms.scalars.y, 0.1);

    // Per axis: the centre texel, then pairs of neighbours (1-2, 3-4, 5-6), each pair read with one
    // bilinear tap placed between them by their weights. Past six texels the taps spread out.
    let reach = 2.5 * sigma;
    let spread = max(1.0, reach / 6.0);
    let pairs = clamp(i32(ceil(reach / spread / 2.0)), 1, MAX_PAIRS);
    var offsets = array<f32, 4>(0.0, 0.0, 0.0, 0.0);
    var weights = array<f32, 4>(1.0, 0.0, 0.0, 0.0);
    for (var p = 1; p <= pairs; p = p + 1) {
        let near = f32(2 * p - 1) * spread;
        let far = f32(2 * p) * spread;
        let near_weight = gaussian(near, sigma);
        let far_weight = gaussian(far, sigma);
        weights[p] = near_weight + far_weight;
        offsets[p] = near + (far - near) * far_weight / max(weights[p], 1e-6);
    }

    let texel = vec2f(1.0, 1.0) / uniforms.resolution;
    let origin = vec2f(pixel) + vec2f(0.5, 0.5);
    var sum = vec4f(0.0, 0.0, 0.0, 0.0);
    var total = 0.0;
    for (var j = -pairs; j <= pairs; j = j + 1) {
        let y_offset = sign(f32(j)) * offsets[abs(j)];
        let y_weight = weights[abs(j)];
        for (var i = -pairs; i <= pairs; i = i + 1) {
            let weight = weights[abs(i)] * y_weight;
            let uv = (origin + vec2f(sign(f32(i)) * offsets[abs(i)], y_offset)) * texel;
            sum = sum + textureSampleLevel(input_texture, input_sampler, uv, 0.0) * weight;
            total = total + weight;
        }
    }
    let blurred = sum / total;

    let color = center.rgb / center.a;
    var around = color;
    if (blurred.a > 0.0) {
        around = blurred.rgb / blurred.a;
    }
    let sharpened = clamp(color + amount * (color - around), vec3f(0.0), vec3f(1.0));
    return vec4f(sharpened * center.a, center.a);
}
