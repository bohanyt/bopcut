struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

struct EffectUniforms {
    resolution: vec2f,
    direction: vec2f,
    // 0 along the rows (reads the clip), 1 along the columns (reads the rows' distances), then how
    // far to look, in texels.
    scalars: vec4f,
    extra: vec4f,
}

@group(0) @binding(0) var input_texture: texture_2d<f32>;
// Bound with the texture; this pass reads texels directly.
@group(0) @binding(1) var input_sampler: sampler;
@group(1) @binding(0) var<uniform> uniforms: EffectUniforms;
// Where the clip is within reach, a cell for each 8 x 8 texels (outline_near.wgsl).
@group(2) @binding(0) var near_texture: texture_2d<f32>;
@group(2) @binding(1) var near_sampler: sampler;

// Nothing of the clip within reach.
const FAR: f32 = 255.0;

// A distance in texels, whole texels in red and the rest in green: one 8-bit channel is too coarse.
fn pack_distance(distance: f32) -> vec4f {
    let kept = min(distance, FAR);
    return vec4f(floor(kept) / 255.0, fract(kept), 0.0, 1.0);
}

// How far the clip is from this texel along the rows: none where it is solid, up to a texel more at
// its soft edge. What is nearly clear (a faint rim a cut-out leaves) is not part of it.
fn nearest(pixel: vec2i, columns: bool) -> f32 {
    if (any(pixel < vec2i(0, 0)) || any(pixel >= vec2i(uniforms.resolution))) {
        return FAR;
    }
    let texel = textureLoad(input_texture, pixel, 0);
    if (columns) {
        return round(texel.r * 255.0) + texel.g;
    }
    let cover = clamp((texel.a - 0.25) / 0.5, 0.0, 1.0);
    return select(FAR, 1.0 - cover, cover > 0.0);
}

// The first two steps of an outline: how far each pixel is from the clip's shape. The rows' pass
// finds the nearest solid texel in its row, the columns' pass the nearest of those, so the distance
// is round, not square.
@fragment
fn fragment_main(input: VertexOutput) -> @location(0) vec4f {
    let pixel = vec2i(floor(input.position.xy));
    if (textureLoad(near_texture, pixel / 8, 0).a < 0.5) {
        return pack_distance(FAR);
    }
    let columns = uniforms.scalars.x > 0.5;
    let reach = i32(clamp(uniforms.scalars.y, 0.0, FAR - 1.0));
    let across = select(vec2i(1, 0), vec2i(0, 1), columns);
    var best = FAR;
    for (var step = 0; step <= reach; step = step + 1) {
        let away = f32(step);
        // Nothing further out is nearer.
        if (away >= best) {
            break;
        }
        let near = min(nearest(pixel - across * step, columns), nearest(pixel + across * step, columns));
        if (near < FAR) {
            best = min(best, select(away + near, sqrt(away * away + near * near), columns));
        }
    }
    return pack_distance(best);
}
