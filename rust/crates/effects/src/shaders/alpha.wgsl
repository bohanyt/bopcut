struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

@group(0) @binding(0) var input_texture: texture_2d<f32>;
// Bound with the texture. The premultiply and unpremultiply passes read the texel under each
// pixel directly; only the upsampling pass filters.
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

// Back to straight color from a blur that ran on a smaller copy: the result is stretched over the
// full-size output with bilinear filtering, which is smooth because the blur is many texels wide.
@fragment
fn upsample_unpremultiply_main(input: VertexOutput) -> @location(0) vec4f {
    let texel = textureSample(input_texture, input_sampler, input.tex_coord);
    if (texel.a <= 0.0) {
        return vec4f(0.0, 0.0, 0.0, 0.0);
    }
    return vec4f(min(texel.rgb / texel.a, vec3f(1.0, 1.0, 1.0)), texel.a);
}
