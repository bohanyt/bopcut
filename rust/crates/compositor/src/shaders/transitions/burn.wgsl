// Ported from GL Transitions, BurnThrough.glsl
// Author: liubailin2020@gmail.com
// License: MIT
// Description: The outgoing image burns away in noisy, glowing patches
// The noise is based on Morgan McGuire @morgan3d, https://www.shadertoy.com/view/4dS3Wd
//
// Parameters: 0, 1 and 2 = the color of the burning edges (red, green, blue).
// Changed from the original: the patches keep their shape on a frame that is not square, the burn starts
// at once and lasts to the end, and the edges only glow where there is a picture.

fn random(st: vec2f) -> f32 {
    return fract(sin(dot(st, vec2f(12.9898, 78.233))) * 43758.5453123);
}

fn noise(st: vec2f) -> f32 {
    let i = floor(st);
    let f = fract(st);
    let a = random(i);
    let b = random(i + vec2f(1.0, 0.0));
    let c = random(i + vec2f(0.0, 1.0));
    let d = random(i + vec2f(1.0, 1.0));
    let u = f * f * (3.0 - 2.0 * f);
    return mix(a, b, u.x) + (c - a) * u.y * (1.0 - u.x) + (d - b) * u.x * u.y;
}

fn fbm(start: vec2f) -> f32 {
    var value = 0.0;
    var amplitude = 0.5;
    var st = start;
    for (var i = 0; i < 4; i = i + 1) {
        value = value + amplitude * noise(st);
        st = st * 2.0;
        amplitude = amplitude * 0.5;
    }
    return value;
}

fn transition(uv: vec2f) -> vec4f {
    let ratio = frame_ratio();
    // Nearly all of the noise is between 0.1 and 0.8: spread over the whole length.
    let n = clamp((fbm(uv * vec2f(max(ratio, 1.0), max(1.0 / ratio, 1.0)) * 4.0) - 0.1) / 0.7, 0.0, 1.0);
    let e = uniforms.progress * 1.05 - 0.05;
    let kept = smoothstep(e, e + 0.05, n);
    let edge = (1.0 - kept) * kept * 5.0;
    let mixed = mix(get_to(uv), get_from(uv), kept);
    return vec4f(mixed.rgb + vec3f(param(0u), param(1u), param(2u)) * edge * mixed.a, mixed.a);
}
