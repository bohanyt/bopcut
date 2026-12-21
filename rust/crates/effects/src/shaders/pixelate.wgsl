struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

struct EffectUniforms {
    resolution: vec2f,
    direction: vec2f,
    // The side of a block in texels.
    scalars: vec4f,
    extra: vec4f,
}

@group(0) @binding(0) var input_texture: texture_2d<f32>;
@group(0) @binding(1) var input_sampler: sampler;
@group(1) @binding(0) var<uniform> uniforms: EffectUniforms;

// Taps per side of a block. Each reads four texels, so blocks up to 12 texels are averaged exactly enough
// not to flicker, and larger ones from an even grid of their texels.
const MAX_TAPS: i32 = 6;

// Each block has the average color of what it covers. The blocks are laid out from the middle, so the
// picture's left and right (and top and bottom) end alike.
@fragment
fn fragment_main(input: VertexOutput) -> @location(0) vec4f {
    let size = max(uniforms.scalars.x, 1.0);
    let middle = uniforms.resolution * 0.5;
    let corner = middle + floor((input.position.xy - middle) / size) * size;
    let low = max(corner, vec2f(0.0, 0.0));
    let high = min(corner + vec2f(size, size), uniforms.resolution);
    let taps = clamp(i32(ceil(size * 0.5)), 1, MAX_TAPS);
    var sum = vec4f(0.0, 0.0, 0.0, 0.0);
    for (var j = 0; j < taps; j = j + 1) {
        for (var i = 0; i < taps; i = i + 1) {
            let at = mix(low, high, (vec2f(f32(i), f32(j)) + vec2f(0.5, 0.5)) / f32(taps));
            sum = sum + textureSampleLevel(input_texture, input_sampler, at / uniforms.resolution, 0.0);
        }
    }
    return sum / f32(taps * taps);
}
