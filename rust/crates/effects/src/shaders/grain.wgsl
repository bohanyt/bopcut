struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

struct EffectUniforms {
    resolution: vec2f,
    direction: vec2f,
    // Amount (1 is strong), grain size in texels, the frame's seed, and 1 for colored grain.
    scalars: vec4f,
    extra: vec4f,
}

@group(0) @binding(0) var input_texture: texture_2d<f32>;
// Bound with the texture; this pass reads the texel under each pixel directly.
@group(0) @binding(1) var input_sampler: sampler;
@group(1) @binding(0) var<uniform> uniforms: EffectUniforms;

// PCG-style hash of a grain cell, its channel and the frame: the same frame always gets the same grain.
fn hash(cell: vec2i, channel: u32, seed: u32) -> f32 {
    var v = vec3u(bitcast<u32>(cell.x), bitcast<u32>(cell.y), seed * 4u + channel);
    v = v * 1664525u + vec3u(1013904223u);
    v.x = v.x + v.y * v.z;
    v.y = v.y + v.z * v.x;
    v.z = v.z + v.x * v.y;
    v = v ^ (v >> vec3u(16u));
    v.x = v.x + v.y * v.z;
    return f32(v.x) / 4294967295.0;
}

// Smooth noise from -1 to 1 at `size` texels per grain: random values on a grid, blended between.
fn noise(position: vec2f, size: f32, channel: u32, seed: u32) -> f32 {
    // Texel centres sit on the grid, so grain of one texel is one random value per pixel.
    let p = (position - vec2f(0.5, 0.5)) / size;
    let cell = vec2i(floor(p));
    let f = fract(p);
    let s = f * f * (3.0 - 2.0 * f);
    let a = hash(cell, channel, seed);
    let b = hash(cell + vec2i(1, 0), channel, seed);
    let c = hash(cell + vec2i(0, 1), channel, seed);
    let d = hash(cell + vec2i(1, 1), channel, seed);
    return mix(mix(a, b, s.x), mix(c, d, s.x), s.y) * 2.0 - 1.0;
}

@fragment
fn fragment_main(input: VertexOutput) -> @location(0) vec4f {
    let texel = textureLoad(input_texture, vec2i(floor(input.position.xy)), 0);
    if (texel.a <= 0.0) {
        return vec4f(0.0, 0.0, 0.0, 0.0);
    }
    let amount = uniforms.scalars.x;
    let size = max(uniforms.scalars.y, 1.0);
    let seed = u32(max(uniforms.scalars.z, 0.0));
    let colored = uniforms.scalars.w > 0.5;

    let color = texel.rgb / texel.a;
    // Film grain shows most in the midtones and least in black and white.
    let luma = dot(color, vec3f(0.2126, 0.7152, 0.0722));
    let strength = 0.25 * amount * (1.0 - 0.7 * (2.0 * luma - 1.0) * (2.0 * luma - 1.0));
    let position = input.position.xy;
    var grain = vec3f(noise(position, size, 0u, seed));
    if (colored) {
        grain = vec3f(grain.x, noise(position, size, 1u, seed), noise(position, size, 2u, seed));
    }
    let grained = clamp(color + grain * strength, vec3f(0.0), vec3f(1.0));
    return vec4f(grained * texel.a, texel.a);
}
