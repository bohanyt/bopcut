// Ported from GL Transitions, FilmBurn.glsl
// Author: Anastasia Dunbar
// License: MIT
// Description: Glowing film-burn light leaks wash over the image and reveal the incoming one
//
// No parameters (the random seed is the original's default).
// Changed from the original: the small glints are measured against the frame's short side, so they stay
// round on any frame, and the light only falls where there is a picture.

const PI: f32 = 3.141592653589793;
const SEED: f32 = 2.31;
const REPEATS: f32 = 50.0;

fn sigmoid(x: f32, a: f32) -> f32 {
    if (x > 0.5) {
        return 1.0 - pow(max(2.0 - x * 2.0, 0.000001), a) / 2.0;
    }
    return pow(max(x * 2.0, 0.000001), a) / 2.0;
}

fn rand(co: f32) -> f32 {
    return fract(sin(co * 24.9898 + SEED) * 43758.5453);
}

fn rand2(co: vec2f) -> f32 {
    return fract(sin(dot(co, vec2f(12.9898, 78.233))) * 43758.5453);
}

fn ease(x: f32) -> f32 {
    return select(2.0 * x * x, 1.0 - 2.0 * (1.0 - x) * (1.0 - x), x > 0.5);
}

fn random(co: vec2f, k: f32) -> f32 {
    return fract(sin(dot(co + 10.0, vec2f(12.9898 + k * 0.5, 78.233 + SEED))) * 43758.5453);
}

fn corners(co: vec2f, k: f32) -> vec4f {
    let c = floor(co);
    return vec4f(random(c, k), random(c + vec2f(1.0, 0.0), k), random(c + vec2f(0.0, 1.0), k), random(c + vec2f(1.0, 1.0), k));
}

fn bilinear(v: vec4f, co: vec2f) -> f32 {
    let x = ease(fract(co.x));
    return mix(mix(v.x, v.y, x), mix(v.z, v.w, x), ease(fract(co.y)));
}

fn smooth_random(co: vec2f, shift: f32) -> f32 {
    return bilinear(mix(corners(co, floor(shift)), corners(co, floor(shift + 1.0)), ease(fract(shift))), co);
}

fn transition(uv: vec2f) -> vec4f {
    let progress = uniforms.progress;
    let swell = max(sin(PI * progress), 0.0);
    // Lengths of the frame's short side.
    let ratio = frame_ratio();
    let square = vec2f(max(ratio, 1.0), max(1.0 / ratio, 1.0));

    var light = vec3f(0.0, 0.0, 0.0);
    for (var i = 0.0; i < 13.0; i = i + 1.0) {
        light = light + sin(uv.x * rand(i) * 6.0 + progress * 8.0 + rand(i + 1.43))
            * sin(uv.y * rand(i + 4.4) * 6.0 + progress * 6.0 + rand(i + 2.4));
        let x = uv.x - bilinear(corners(vec2f(progress * 1.3), i + 1.0), vec2f(progress * 1.3));
        let y = uv.y - smooth_random(vec2f(progress * 0.5), i + 6.25);
        let sharp = mix(20.0, 70.0, rand(i));
        light = light + 1.0 - clamp(length(vec2f(x, y) * square) * sharp, 0.0, 1.0);
    }
    light = (light + 4.0) / 11.0;
    light = pow(abs(light * vec3f(1.0, 0.7, 0.6)), vec3f(1.0, 2.0 - swell, 1.3)) * swell;

    let p = (uv - 0.5) * (1.0 + smooth_random(vec2f(progress * 5.0), 6.3) * swell * 0.05) + 0.5;
    let blur_amount = swell * 0.03;
    let turned = sigmoid(progress, 10.0);
    var blurred = vec4f(0.0, 0.0, 0.0, 0.0);
    var direction = vec2f(1.0, 0.0);
    // From one tap to the next, degrees(360 / REPEATS) as the original has it.
    let turn = vec2f(cos(412.5296125), sin(412.5296125));
    for (var i = 0.0; i < REPEATS; i = i + 1.0) {
        let at = p + direction * (rand2(vec2f(i, p.x + p.y)) + blur_amount) * blur_amount;
        blurred = blurred + mix(get_from(at), get_to(at), turned);
        direction = vec2f(direction.x * turn.x - direction.y * turn.y, direction.x * turn.y + direction.y * turn.x);
    }
    blurred = blurred / REPEATS;
    return vec4f(blurred.rgb + light * blurred.a, blurred.a);
}
