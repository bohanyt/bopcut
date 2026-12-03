struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

struct EffectUniforms {
    resolution: vec2f,
    direction: vec2f,
    // How strongly the glow lights the image (1 adds the blurred bright parts once).
    scalars: vec4f,
    extra: vec4f,
}

// The blurred bright parts, premultiplied. A wide glow blurs a smaller copy, stretched back here
// with bilinear filtering.
@group(0) @binding(0) var input_texture: texture_2d<f32>;
@group(0) @binding(1) var input_sampler: sampler;
@group(1) @binding(0) var<uniform> uniforms: EffectUniforms;
// The chain's source, in straight color, the size of the output.
@group(2) @binding(0) var source_texture: texture_2d<f32>;
// Bound with the texture; the source is read texel by texel.
@group(2) @binding(1) var source_sampler: sampler;

// The last step of a glow: lights the source with the glow as a screen blend (1 - (1 - a)(1 - b))
// on premultiplied color, so light only adds, nothing goes past white, and the glow reaches past
// the edges of text on a transparent layer. The result is straight color, like every chain's.
@fragment
fn fragment_main(input: VertexOutput) -> @location(0) vec4f {
    let glow = min(
        textureSample(input_texture, input_sampler, input.tex_coord) * uniforms.scalars.x,
        vec4f(1.0, 1.0, 1.0, 1.0),
    );
    let straight = textureLoad(source_texture, vec2i(floor(input.position.xy)), 0);
    let source = vec4f(straight.rgb * straight.a, straight.a);
    let lit = source + glow - source * glow;
    if (lit.a <= 0.0) {
        return vec4f(0.0, 0.0, 0.0, 0.0);
    }
    return vec4f(min(lit.rgb / lit.a, vec3f(1.0, 1.0, 1.0)), lit.a);
}
