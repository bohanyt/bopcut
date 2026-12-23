struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

struct EffectUniforms {
    resolution: vec2f,
    direction: vec2f,
    // How many times larger the picture gets (1 or more), then the point that stays where it is, from 0
    // to 1 across and down.
    scalars: vec4f,
    extra: vec4f,
}

@group(0) @binding(0) var input_texture: texture_2d<f32>;
@group(0) @binding(1) var input_sampler: sampler;
@group(1) @binding(0) var<uniform> uniforms: EffectUniforms;

@fragment
fn fragment_main(input: VertexOutput) -> @location(0) vec4f {
    let still = uniforms.scalars.yz;
    let at = still + (input.position.xy / uniforms.resolution - still) / uniforms.scalars.x;
    return textureSampleLevel(input_texture, input_sampler, at, 0.0);
}
