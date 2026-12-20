struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

struct EffectUniforms {
    resolution: vec2f,
    direction: vec2f,
    // The outline's color, then its width in texels.
    scalars: vec4f,
    // How much of the width fades out (0 to 1), then the opacity of the clip and its outline.
    extra: vec4f,
}

// How far each pixel is from the clip's shape (outline_spread.wgsl).
@group(0) @binding(0) var input_texture: texture_2d<f32>;
@group(0) @binding(1) var input_sampler: sampler;
@group(1) @binding(0) var<uniform> uniforms: EffectUniforms;
// The chain's source, in straight color, the size of the output.
@group(2) @binding(0) var source_texture: texture_2d<f32>;
// Bound with the texture; the source is read texel by texel.
@group(2) @binding(1) var source_sampler: sampler;

// The last step of an outline: the clip over a solid shape that reaches `width` past its edge. The
// outline goes on under the clip's soft edge, so no background shows between the two. The result is
// straight color, like every chain's.
@fragment
fn fragment_main(input: VertexOutput) -> @location(0) vec4f {
    let pixel = vec2i(floor(input.position.xy));
    let stored = textureLoad(input_texture, pixel, 0);
    let distance = round(stored.r * 255.0) + stored.g;
    let width = uniforms.scalars.w;
    let fade = max(1.0, uniforms.extra.x * width);
    var cover = clamp((width + 1.0 - distance) / fade, 0.0, 1.0);
    if (fade > 1.0) {
        cover = cover * cover * (3.0 - 2.0 * cover);
    }
    let source = textureLoad(source_texture, pixel, 0);
    let alpha = source.a + cover * (1.0 - source.a);
    if (alpha <= 0.0) {
        return vec4f(0.0, 0.0, 0.0, 0.0);
    }
    let color = source.rgb * source.a + uniforms.scalars.xyz * cover * (1.0 - source.a);
    return vec4f(min(color / alpha, vec3f(1.0, 1.0, 1.0)), alpha * uniforms.extra.y);
}
