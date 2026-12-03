struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

@group(0) @binding(0) var over_black: texture_2d<f32>;
// Bound with the textures; this pass reads texels directly.
@group(0) @binding(1) var black_sampler: sampler;
@group(1) @binding(0) var over_white: texture_2d<f32>;
@group(1) @binding(1) var white_sampler: sampler;

// With normal blending, the frame over black is color * alpha and over white is
// color * alpha + 1 - alpha: alpha is one minus their difference, and the frame over black is
// already the premultiplied color a layer texture holds.
@fragment
fn fragment_main(input: VertexOutput) -> @location(0) vec4f {
    let texel = vec2i(floor(input.position.xy));
    let black = textureLoad(over_black, texel, 0).rgb;
    let white = textureLoad(over_white, texel, 0).rgb;
    let alpha = clamp(1.0 - dot(white - black, vec3f(1.0 / 3.0)), 0.0, 1.0);
    if (alpha <= 0.0) {
        return vec4f(0.0, 0.0, 0.0, 0.0);
    }
    return vec4f(min(black, vec3f(alpha)), alpha);
}
