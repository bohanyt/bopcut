struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

struct EffectUniforms {
    resolution: vec2f,
    direction: vec2f,
    // The side that is kept: 0 left, 1 right, 2 top, 3 bottom, 4 the top left quarter. Then where the
    // mirror stands, from 0 to 1 across (left, right, quarter) or down (top, bottom, quarter).
    scalars: vec4f,
    extra: vec4f,
}

@group(0) @binding(0) var input_texture: texture_2d<f32>;
@group(0) @binding(1) var input_sampler: sampler;
@group(1) @binding(0) var<uniform> uniforms: EffectUniforms;

// `at` on the kept side stays; on the other one it is reflected. Where the kept side is the smaller one
// its reflection ends inside the picture, and is reflected again there.
fn reflected(at: f32, mirror: f32, keeps_start: bool) -> f32 {
    var place = at;
    if ((at > mirror) == keeps_start) {
        place = 2.0 * mirror - at;
    }
    return 1.0 - abs(1.0 - abs(place));
}

@fragment
fn fragment_main(input: VertexOutput) -> @location(0) vec4f {
    let side = i32(uniforms.scalars.x);
    let mirror = uniforms.scalars.y;
    var at = input.position.xy / uniforms.resolution;
    if (side == 0 || side == 1 || side == 4) {
        at.x = reflected(at.x, mirror, side != 1);
    }
    if (side >= 2) {
        at.y = reflected(at.y, mirror, side != 3);
    }
    return textureSampleLevel(input_texture, input_sampler, at, 0.0);
}
