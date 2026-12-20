// Ported from GL Transitions, DirectionalWarp.glsl
// Author: pschroen
// License: MIT
// Description: A wipe with a warped, smeared edge: the images stretch out of and into the center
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
    let d = v.x * 0.5 + v.y * 0.5;
    let m = 1.0 - smoothstep(-smoothness, 0.0, dot(v, uv) - (d - 0.5 + uniforms.progress * (1.0 + smoothness)));
    return mix(get_from((uv - 0.5) * (1.0 - m) + 0.5), get_to((uv - 0.5) * m + 0.5), m);
}
