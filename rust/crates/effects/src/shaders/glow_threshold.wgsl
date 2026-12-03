struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

struct EffectUniforms {
    resolution: vec2f,
    direction: vec2f,
    // The threshold, 0 to 1, on the brightness of straight color.
    scalars: vec4f,
    extra: vec4f,
}

@group(0) @binding(0) var input_texture: texture_2d<f32>;
// Bound with the texture; this pass reads the texel under each pixel directly.
@group(0) @binding(1) var input_sampler: sampler;
@group(1) @binding(0) var<uniform> uniforms: EffectUniforms;

// The first step of a glow: keeps the parts brighter than the threshold, which the blur then
// spreads. A pixel at the threshold keeps nothing and a white one keeps all of itself, so dark parts
// never glow (a dark glow would show as a shadow around them). Brightness is read from straight
// color, so a soft edge of white text keeps its share. The chain holds premultiplied color.
@fragment
fn fragment_main(input: VertexOutput) -> @location(0) vec4f {
    let texel = textureLoad(input_texture, vec2i(floor(input.position.xy)), 0);
    if (texel.a <= 0.0) {
        return vec4f(0.0, 0.0, 0.0, 0.0);
    }
    let brightness = dot(texel.rgb / texel.a, vec3f(0.2126, 0.7152, 0.0722));
    let threshold = uniforms.scalars.x;
    let weight = clamp((brightness - threshold) / max(1.0 - threshold, 0.001), 0.0, 1.0);
    return texel * weight;
}
