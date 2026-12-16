// Ported from GL Transitions, CrossZoom.glsl
// License: MIT
// Author: rectalogic
// Description: A crossfade through a strong zoom blur
// ported by gre from https://gist.github.com/rectalogic/b86b90161503a0023231
// Converted from https://github.com/rectalogic/rendermix-basic-effects/blob/master/assets/com/rendermix/CrossZoom/CrossZoom.frag
// Which is based on https://github.com/evanw/glfx.js/blob/master/src/filters/blur/zoomblur.js
// With additional easing functions from https://github.com/rectalogic/rendermix-basic-effects/blob/master/assets/com/rendermix/Easing/Easing.glsllib
//
// Parameters: 0 = blur strength (0 to 1).

const PI: f32 = 3.141592653589793;

fn exponential_ease_in_out(time: f32) -> f32 {
    if (time <= 0.0) {
        return 0.0;
    }
    if (time >= 1.0) {
        return 1.0;
    }
    let t = time * 2.0;
    if (t < 1.0) {
        return 0.5 * pow(2.0, 10.0 * (t - 1.0));
    }
    return 0.5 * (2.0 - pow(2.0, -10.0 * (t - 1.0)));
}

fn random(co: vec2f) -> f32 {
    return fract(sin(dot(co, vec2f(12.9898, 78.233))) * 43758.5453);
}

fn transition(uv: vec2f) -> vec4f {
    let progress = uniforms.progress;
    // The centre moves across the middle half of the frame.
    let center = vec2f(0.25 + 0.5 * progress, 0.5);
    let dissolve = exponential_ease_in_out(progress);
    // A mirrored sine: none, the full strength halfway, none again.
    let strength = -param(0u) / 2.0 * (cos(PI * progress / 0.5) - 1.0);
    let to_center = center - uv;
    // Randomised lookups hide the fixed number of samples; the same pixel always gets the same one.
    let offset = random(uv);
    var color = vec4f(0.0, 0.0, 0.0, 0.0);
    var total = 0.0;
    for (var t = 0.0; t <= 40.0; t = t + 1.0) {
        let percent = (t + offset) / 40.0;
        let weight = 4.0 * (percent - percent * percent);
        let at = uv + to_center * percent * strength;
        color = color + mix(get_from(at), get_to(at), dissolve) * weight;
        total = total + weight;
    }
    return color / total;
}
