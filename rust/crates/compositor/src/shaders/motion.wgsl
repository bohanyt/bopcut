struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

struct Moment {
    center: vec2f,
    // Negative along an axis the picture is flipped on.
    size: vec2f,
    cos_rotation: f32,
    sin_rotation: f32,
    opacity: f32,
    _padding: f32,
}

struct MotionUniforms {
    resolution: vec2f,
    count: f32,
    alpha_scale: f32,
    // As many as `MOTION_MOMENTS` in motion.rs.
    moments: array<Moment, 64>,
}

@group(0) @binding(0) var source_texture: texture_2d<f32>;
@group(0) @binding(1) var source_sampler: sampler;
@group(1) @binding(0) var<uniform> uniforms: MotionUniforms;

// `layer.wgsl` at each of the moments, averaged: a pixel is as covered as the share of them that covers it.
@fragment
fn fragment_main(input: VertexOutput) -> @location(0) vec4f {
    let pixel = input.tex_coord * uniforms.resolution;
    let count = u32(uniforms.count);
    var sum = vec4f(0.0, 0.0, 0.0, 0.0);
    for (var index = 0u; index < count; index = index + 1u) {
        let moment = uniforms.moments[index];
        let offset = pixel - moment.center;
        let local = vec2f(
            offset.x * moment.cos_rotation + offset.y * moment.sin_rotation,
            offset.y * moment.cos_rotation - offset.x * moment.sin_rotation,
        );
        let uv = local / moment.size + vec2f(0.5, 0.5);
        // Written so that a picture shrunk to nothing, whose uv is no number, is left out too.
        if (!(uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0)) {
            continue;
        }
        // Premultiplied as the texture holds it, so that a clear part adds no color.
        sum = sum + textureSampleLevel(source_texture, source_sampler, uv, 0.0) * moment.opacity;
    }
    let average = sum / max(uniforms.count, 1.0);
    return vec4f(average.rgb / max(average.a, 1.0e-8), average.a * uniforms.alpha_scale);
}
