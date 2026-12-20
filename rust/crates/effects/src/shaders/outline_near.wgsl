struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

struct EffectUniforms {
    // The size of the clip's picture, also for the passes on the small map.
    resolution: vec2f,
    direction: vec2f,
    // The step (0 makes the map, 1 widens it along the rows, 2 along the columns), then how many
    // cells to widen it by.
    scalars: vec4f,
    extra: vec4f,
}

@group(0) @binding(0) var input_texture: texture_2d<f32>;
@group(0) @binding(1) var input_sampler: sampler;
@group(1) @binding(0) var<uniform> uniforms: EffectUniforms;

// A small map of where an outline can be: a cell for each 8 x 8 texels, solid where the clip is
// within reach. `outline_spread.wgsl` searches only there: most of a frame is far from any edge, and
// looking in every direction from each of its pixels took most of an outline's time.
@fragment
fn fragment_main(input: VertexOutput) -> @location(0) vec4f {
    let cell = vec2i(floor(input.position.xy));
    if (uniforms.scalars.x < 0.5) {
        // One bilinear tap for each 2 x 2 texels. A texel that counts as the clip (above 0.25) makes
        // its tap at least a quarter of that.
        var most = 0.0;
        for (var y = 0; y < 4; y = y + 1) {
            for (var x = 0; x < 4; x = x + 1) {
                let at = vec2f(cell) * 8.0 + vec2f(f32(x), f32(y)) * 2.0 + vec2f(1.0, 1.0);
                most = max(most, textureSampleLevel(input_texture, input_sampler, at / uniforms.resolution, 0.0).a);
            }
        }
        return vec4f(0.0, 0.0, 0.0, select(0.0, 1.0, most > 0.06));
    }
    let across = select(vec2i(1, 0), vec2i(0, 1), uniforms.scalars.x > 1.5);
    let cells = vec2i(textureDimensions(input_texture));
    let reach = i32(uniforms.scalars.y);
    for (var step = -reach; step <= reach; step = step + 1) {
        let at = cell + across * step;
        if (all(at >= vec2i(0, 0)) && all(at < cells)) {
            if (textureLoad(input_texture, at, 0).a > 0.5) {
                return vec4f(0.0, 0.0, 0.0, 1.0);
            }
        }
    }
    return vec4f(0.0, 0.0, 0.0, 0.0);
}
