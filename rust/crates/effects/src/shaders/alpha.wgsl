struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

@group(0) @binding(0) var input_texture: texture_2d<f32>;
// Bound with the texture; these passes read the texel under each pixel directly.
@group(0) @binding(1) var input_sampler: sampler;

fn texel_under(position: vec4f) -> vec4f {
    return textureLoad(input_texture, vec2i(floor(position.xy)), 0);
}

// Effect passes filter premultiplied color, so a transparent texel adds no color to its neighbors.
@fragment
fn premultiply_main(input: VertexOutput) -> @location(0) vec4f {
    let texel = texel_under(input.position);
    return vec4f(texel.rgb * texel.a, texel.a);
}

// Back to straight color, which masks and blend.wgsl read.
@fragment
fn unpremultiply_main(input: VertexOutput) -> @location(0) vec4f {
    let texel = texel_under(input.position);
    if (texel.a <= 0.0) {
        return vec4f(0.0, 0.0, 0.0, 0.0);
    }
    return vec4f(min(texel.rgb / texel.a, vec3f(1.0, 1.0, 1.0)), texel.a);
}
