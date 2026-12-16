// Ported from GL Transitions, CircleOpen.glsl
// Author: gre
// License: MIT
// Description: A soft-edged circle opens from the center to reveal the incoming image
//
// Parameters: 0 = opens (1) or closes (0); 1 = smoothness, the soft edge's width (0 to 1).
// Changed from the original: the distance is measured in pixels, so the circle stays round on a frame
// that is not square, and reaches the corners when it is fully open.

fn transition(uv: vec2f) -> vec4f {
    let opening = param(0u) >= 0.5;
    let smoothness = max(param(1u), 0.0001);
    let progress = uniforms.progress;
    let x = select(1.0 - progress, progress, opening);
    let aspect = vec2f(frame_ratio(), 1.0);
    let from_center = length((uv - vec2f(0.5, 0.5)) * aspect) / length(vec2f(0.5, 0.5) * aspect);
    let m = smoothstep(-smoothness, 0.0, from_center - x * (1.0 + smoothness));
    return mix(get_from(uv), get_to(uv), select(m, 1.0 - m, opening));
}
