struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

struct EffectUniforms {
    resolution: vec2f,
    direction: vec2f,
    // Brightness, contrast, saturation and temperature, each from -1 to 1 (0 changes nothing).
    scalars: vec4f,
    // Tint, from -1 to 1.
    extra: vec4f,
}

@group(0) @binding(0) var input_texture: texture_2d<f32>;
// Bound with the texture; this pass reads the texel under each pixel directly.
@group(0) @binding(1) var input_sampler: sampler;
@group(1) @binding(0) var<uniform> uniforms: EffectUniforms;

// The chain holds premultiplied color; the adjustments work on straight color.
@fragment
fn fragment_main(input: VertexOutput) -> @location(0) vec4f {
    let texel = textureLoad(input_texture, vec2i(floor(input.position.xy)), 0);
    if (texel.a <= 0.0) {
        return vec4f(0.0, 0.0, 0.0, 0.0);
    }
    let brightness = uniforms.scalars.x;
    let contrast = uniforms.scalars.y;
    let saturation = uniforms.scalars.z;
    let temperature = uniforms.scalars.w;
    let tint = uniforms.extra.x;

    var color = texel.rgb / texel.a;
    // Warmer is more red and less blue; a positive tint is less green (towards magenta).
    color = color * vec3f(1.0 + 0.2 * temperature, 1.0 - 0.2 * tint, 1.0 - 0.2 * temperature);
    // In stops: 1 doubles the light, -1 halves it.
    color = color * exp2(brightness);
    // Around middle gray: -1 is flat gray, 1 doubles the distance from it.
    color = (color - vec3f(0.5)) * (1.0 + contrast) + vec3f(0.5);
    // From the color's luma (Rec. 709): -1 is gray, 1 doubles the distance from it.
    let luma = dot(color, vec3f(0.2126, 0.7152, 0.0722));
    color = mix(vec3f(luma), color, 1.0 + saturation);
    color = clamp(color, vec3f(0.0), vec3f(1.0));
    return vec4f(color * texel.a, texel.a);
}
