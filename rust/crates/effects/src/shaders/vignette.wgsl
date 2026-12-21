struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

struct EffectUniforms {
    resolution: vec2f,
    direction: vec2f,
    // How dark the corners get (1 is black), and where the dark starts: 0 in the middle, 1 at the edges.
    scalars: vec4f,
    extra: vec4f,
}

@group(0) @binding(0) var input_texture: texture_2d<f32>;
// Bound with the texture; this pass reads the texel under each pixel directly.
@group(0) @binding(1) var input_sampler: sampler;
@group(1) @binding(0) var<uniform> uniforms: EffectUniforms;

// From where the dark starts to where it is full: 1 is half the picture's width and height.
const FALLOFF: f32 = 0.9;

@fragment
fn fragment_main(input: VertexOutput) -> @location(0) vec4f {
    let texel = textureLoad(input_texture, vec2i(floor(input.position.xy)), 0);
    let amount = uniforms.scalars.x;
    let start = uniforms.scalars.y;
    // An ellipse in the picture's own shape: 1 in the middle of each edge, 1.41 in the corners.
    let from_middle = length(input.position.xy / uniforms.resolution * 2.0 - vec2f(1.0, 1.0));
    let dark = smoothstep(start, start + FALLOFF, from_middle);
    return vec4f(texel.rgb * (1.0 - amount * dark), texel.a);
}
