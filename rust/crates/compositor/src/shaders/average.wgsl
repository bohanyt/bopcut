struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

struct AverageUniforms {
    // How much of the result is the second layer.
    share: f32,
    _padding_0: f32,
    _padding_1: f32,
    _padding_2: f32,
}

@group(0) @binding(0) var first_texture: texture_2d<f32>;
@group(0) @binding(1) var first_sampler: sampler;
@group(1) @binding(0) var second_texture: texture_2d<f32>;
@group(1) @binding(1) var second_sampler: sampler;
@group(2) @binding(0) var<uniform> uniforms: AverageUniforms;

// Two layers with straight color, as a layer pass leaves them, mixed by how much each covers.
@fragment
fn fragment_main(input: VertexOutput) -> @location(0) vec4f {
    let texel = vec2i(floor(input.position.xy));
    let first = textureLoad(first_texture, texel, 0);
    let second = textureLoad(second_texture, texel, 0);
    let first_weight = first.a * (1.0 - uniforms.share);
    let second_weight = second.a * uniforms.share;
    let alpha = first_weight + second_weight;
    let rgb = (first.rgb * first_weight + second.rgb * second_weight) / max(alpha, 1.0e-8);
    return vec4f(rgb, alpha);
}
