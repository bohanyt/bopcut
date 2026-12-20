// Ported from GL Transitions, Pixelize.glsl
// Author: gre
// License: MIT
// Description: Both images pixelate, crossfade, then sharpen again
// forked from https://gist.github.com/benraziel/c528607361d90a072e98
//
// Parameters: 0 = the blocks' size halfway (0 to 1: the largest is a tenth of the frame's short side).
// Changed from the original: the blocks are square on any frame, and grow from its center.

const STEPS: f32 = 50.0;

fn transition(uv: vec2f) -> vec4f {
    let progress = uniforms.progress;
    let strength = ceil(min(progress, 1.0 - progress) * STEPS) / STEPS;
    let short_side = min(uniforms.resolution.x, uniforms.resolution.y);
    let block = 2.0 * strength * max(param(0u), 0.0) * 0.1 * short_side / max(uniforms.resolution, vec2f(1.0, 1.0));
    var at = uv;
    if (min(block.x, block.y) > 0.0) {
        at = clamp((floor((uv - 0.5) / block) + 0.5) * block + 0.5, vec2f(0.0, 0.0), vec2f(1.0, 1.0));
    }
    return mix(get_from(at), get_to(at), progress);
}
