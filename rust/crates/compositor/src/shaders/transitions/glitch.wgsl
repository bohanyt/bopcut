// Ported from GL Transitions, GlitchMemories.glsl
// Author: Gunnar Roth
// based on work from natewave
// License: MIT
// Description: A crossfade with glitchy, color-shifted blocks
//
// No parameters.

fn transition(p: vec2f) -> vec4f {
    let progress = uniforms.progress;
    let block = floor(p / vec2f(16.0, 16.0));
    var uv_noise = block / vec2f(64.0, 64.0);
    uv_noise = uv_noise + floor(vec2f(progress, progress) * vec2f(1200.0, 3500.0)) / vec2f(64.0, 64.0);
    let dist = (fract(uv_noise) - 0.5) * 0.3 * (1.0 - progress) * smoothstep(0.0, 0.05, progress);
    let red = p + dist * 0.2;
    let green = p + dist * 0.3;
    let blue = p + dist * 0.5;

    let center = mix(get_from(green), get_to(green), progress);
    return vec4f(
        mix(get_from(red), get_to(red), progress).r,
        center.g,
        mix(get_from(blue), get_to(blue), progress).b,
        center.a,
    );
}
