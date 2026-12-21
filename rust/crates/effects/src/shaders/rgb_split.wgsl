struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

struct EffectUniforms {
    resolution: vec2f,
    direction: vec2f,
    // How far red moves, across and down, in texels; blue moves as far the other way.
    scalars: vec4f,
    extra: vec4f,
}

@group(0) @binding(0) var input_texture: texture_2d<f32>;
@group(0) @binding(1) var input_sampler: sampler;
@group(1) @binding(0) var<uniform> uniforms: EffectUniforms;

// The chain holds premultiplied color, so each channel can be read where it came from: past the shape's
// edge red and blue show on their own, and the alpha covers all three.
@fragment
fn fragment_main(input: VertexOutput) -> @location(0) vec4f {
    let shift = uniforms.scalars.xy;
    let position = input.position.xy;
    let green = textureLoad(input_texture, vec2i(floor(position)), 0);
    let red = textureSampleLevel(input_texture, input_sampler, (position - shift) / uniforms.resolution, 0.0);
    let blue = textureSampleLevel(input_texture, input_sampler, (position + shift) / uniforms.resolution, 0.0);
    return vec4f(red.r, green.g, blue.b, max(green.a, max(red.a, blue.a)));
}
