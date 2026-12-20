// Ported from GL Transitions, Ripple.glsl
// Author: gre
// License: MIT
// Description: Ripples spread from the center while crossfading
//
// Parameters: 0 = how far the ripples push the image (0 to 1; the original's strength is 0.25).
// Changed from the original: the rings are round on a frame that is not square, and they swell from
// nothing at the start instead of jumping in. Past its edge the image goes on mirrored, not smeared.

const FREQUENCY: f32 = 100.0;
const SPEED: f32 = 50.0;

fn transition(uv: vec2f) -> vec4f {
    let progress = uniforms.progress;
    let direction = uv - vec2f(0.5, 0.5);
    let aspect = vec2f(frame_ratio(), 1.0);
    // As far as the corner of a square frame at the frame's own corners.
    let distance_out = length(direction * aspect) / length(aspect) * sqrt(2.0);
    let wave = sin(progress * distance_out * FREQUENCY - progress * SPEED) + 0.5;
    let offset = direction * wave * param(0u) / 7.5 * smoothstep(0.0, 0.2, progress);
    let at = 1.0 - abs(1.0 - abs(uv + offset));
    return mix(get_from(at), get_to(uv), smoothstep(0.2, 1.0, progress));
}
