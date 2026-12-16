struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

struct MaskUniforms {
    inverted: f32,
    // Only for combine_main: whether the masks before this one are read the other way around, and
    // whether this one adds its shape to them (1) or keeps only what lies in both (0).
    base_inverted: f32,
    adds: f32,
    _pad: f32,
}

@group(0) @binding(0) var layer_texture: texture_2d<f32>;
@group(0) @binding(1) var layer_sampler: sampler;
@group(1) @binding(0) var mask_texture: texture_2d<f32>;
@group(1) @binding(1) var mask_sampler: sampler;
@group(2) @binding(0) var<uniform> uniforms: MaskUniforms;

@fragment
fn fragment_main(input: VertexOutput) -> @location(0) vec4f {
    let layer = textureSample(layer_texture, layer_sampler, input.tex_coord);
    let mask = textureSample(mask_texture, mask_sampler, input.tex_coord).a;
    let alpha = select(mask, 1.0 - mask, uniforms.inverted > 0.5);
    return vec4f(layer.rgb, layer.a * alpha);
}

/// What two masks leave together, as a mask: `layer_texture` is what the ones before leave.
@fragment
fn combine_main(input: VertexOutput) -> @location(0) vec4f {
    let base_alpha = textureSample(layer_texture, layer_sampler, input.tex_coord).a;
    let mask_alpha = textureSample(mask_texture, mask_sampler, input.tex_coord).a;
    let base = select(base_alpha, 1.0 - base_alpha, uniforms.base_inverted > 0.5);
    let mask = select(mask_alpha, 1.0 - mask_alpha, uniforms.inverted > 0.5);
    let both = base * mask;
    return vec4f(select(both, base + mask - both, uniforms.adds > 0.5));
}
