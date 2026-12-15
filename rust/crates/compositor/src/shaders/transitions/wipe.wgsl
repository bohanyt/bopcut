// Ported from GL Transitions, DirectionalWipe.glsl
// Author: gre
// License: MIT
// Description: A straight wipe in any direction, soft-edged; a smoothness of 0 gives a hard edge
//
// Parameters: 0 and 1 = the direction the edge travels (x to the right, y down: -1, 0 travels left);
// 2 = smoothness, the soft edge's width (0 to 1).

fn transition(uv: vec2f) -> vec4f {
    var direction = vec2f(param(0u), param(1u));
    if (dot(direction, direction) < 0.000001) {
        direction = vec2f(-1.0, 0.0);
    }
    var v = normalize(direction);
    v = v / (abs(v.x) + abs(v.y));
    // smoothstep needs two different edges.
    let smoothness = max(param(2u), 0.0001);
    let center = vec2f(0.5, 0.5);
    let d = v.x * center.x + v.y * center.y;
    let progress = uniforms.progress;
    let m = (1.0 - step(progress, 0.0))
        * (1.0 - smoothstep(-smoothness, 0.0, v.x * uv.x + v.y * uv.y - (d - 0.5 + progress * (1.0 + smoothness))));
    return mix(get_from(uv), get_to(uv), m);
}
