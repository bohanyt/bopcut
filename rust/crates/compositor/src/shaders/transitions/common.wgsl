// Shared by every transition (see transitions.rs): the clip before the cut ("from") and the clip after
// it ("to") are each drawn alone on a frame-sized texture in straight color, as `render_layer` makes
// them. A kind's `transition` mixes them in premultiplied color, so a clip that does not fill the frame
// mixes with see-through areas instead of black; the result goes out in straight color again.

struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

struct TransitionUniforms {
    resolution: vec2f,
    // 0 at the start of the transition, 1 at its end, eased by the caller.
    progress: f32,
    _pad0: f32,
    // The kind's settings in its order, missing ones at their defaults (transitions.rs).
    params: array<vec4f, 2>,
}

@group(0) @binding(0) var from_texture: texture_2d<f32>;
@group(0) @binding(1) var from_sampler: sampler;
@group(1) @binding(0) var to_texture: texture_2d<f32>;
@group(1) @binding(1) var to_sampler: sampler;
@group(2) @binding(0) var<uniform> uniforms: TransitionUniforms;

fn param(index: u32) -> f32 {
    return uniforms.params[index / 4u][index % 4u];
}

/// Width over height of the frame.
fn frame_ratio() -> f32 {
    return uniforms.resolution.x / max(uniforms.resolution.y, 1.0);
}

/// The clip before the cut at `uv` (0 to 1, y down), premultiplied. Sampled at one level, so a kind may
/// sample it anywhere in its code.
fn get_from(uv: vec2f) -> vec4f {
    let color = textureSampleLevel(from_texture, from_sampler, uv, 0.0);
    return vec4f(color.rgb * color.a, color.a);
}

/// The clip after the cut at `uv`, premultiplied.
fn get_to(uv: vec2f) -> vec4f {
    let color = textureSampleLevel(to_texture, to_sampler, uv, 0.0);
    return vec4f(color.rgb * color.a, color.a);
}

/// A random number from 0 to 1 for a whole-numbered `cell`, another one for every `salt`. Whole-number
/// arithmetic (pcg3d, Jarzynski and Olano, "Hash Functions for GPU Rendering"), so every graphics card
/// gets the same: the usual `fract(sin(x) * 43758.5)` differs between cards, and with it the pattern
/// between the preview and an export made on another card.
fn cell_random(cell: vec2f, salt: u32) -> f32 {
    var v = vec3u(bitcast<vec2u>(vec2i(cell)), salt) * 1664525u + 1013904223u;
    v.x = v.x + v.y * v.z;
    v.y = v.y + v.z * v.x;
    v.z = v.z + v.x * v.y;
    v = v ^ (v >> vec3u(16u));
    v.x = v.x + v.y * v.z;
    v.y = v.y + v.z * v.x;
    v.z = v.z + v.x * v.y;
    return f32(v.x >> 8u) / 16777215.0;
}

@fragment
fn fragment_main(input: VertexOutput) -> @location(0) vec4f {
    let mixed = transition(input.tex_coord);
    if (mixed.a <= 0.0) {
        return vec4f(0.0, 0.0, 0.0, 0.0);
    }
    return vec4f(min(mixed.rgb / mixed.a, vec3f(1.0, 1.0, 1.0)), min(mixed.a, 1.0));
}
