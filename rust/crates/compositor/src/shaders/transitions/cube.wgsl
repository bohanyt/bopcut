// Ported from GL Transitions, Cube.glsl
// Author: gre
// License: MIT
// Description: The two images are faces of a box that turns a quarter turn in perspective, the outgoing
// face darkening as it turns away, above a reflective floor
//
// No parameters (the original's defaults).

const PI: f32 = 3.141592653589793;
/// Amount of perspective.
const PERSP: f32 = 0.7;
/// How far the camera pulls back mid-turn, as a part of the frame.
const UNZOOM: f32 = 0.3;
const REFLECTION: f32 = 0.4;
/// Gap between the box and its reflection, as a percentage of the frame height.
const FLOATING: f32 = 3.0;
/// How much the faces darken as they turn away, and the shadow on the floor.
const SHADING: f32 = 0.5;
const EDGE: f32 = 0.002;

/// Away from zero, so it can be divided by.
fn nonzero(value: f32) -> f32 {
    return select(max(value, 0.000001), min(value, -0.000001), value < 0.0);
}

/// The image on a face (0 the outgoing one's, 1 the incoming one's) at `at`, its height going up.
fn face_color(at: vec2f, face: f32) -> vec4f {
    let uv = vec2f(at.x, 1.0 - at.y);
    if (face < 0.5) {
        return get_from(uv);
    }
    return get_to(uv);
}

/// The ray (eye, dir) in the box's frame, the box turned by (c, s) around its vertical axis: (distance
/// along the ray, horizontal position on the face, height, face), a negative distance where it misses.
fn hit_box(eye: vec3f, dir: vec3f, w: f32, c: f32, s: f32) -> vec4f {
    let miss = vec4f(-1.0, -1.0, -1.0, -1.0);
    let pivot = vec2f(0.5 * w, 0.5 * w);
    let e = eye.xz - pivot;
    let o = vec2f(e.x * c + e.y * s, -e.x * s + e.y * c) + pivot;
    let d = vec2f(dir.x * c + dir.z * s, -dir.x * s + dir.z * c);
    let inv = vec2f(1.0 / nonzero(d.x), 1.0 / nonzero(d.y));
    let t0 = -o * inv;
    let t1 = (vec2f(w, w) - o) * inv;
    let tn = min(t0, t1);
    let tf = max(t0, t1);
    let tin = max(tn.x, tn.y);
    if (tin <= 0.0 || tin > min(tf.x, tf.y)) {
        return miss;
    }
    let hit = o + tin * d;
    let y = eye.y + tin * dir.y;
    if (y < 0.0 || y > 1.0) {
        return miss;
    }
    // The face first entered: z = 0 is the outgoing face, x = 0 the incoming one, the others are hidden.
    if (tn.y >= tn.x) {
        if (d.y <= 0.0) {
            return miss;
        }
        return vec4f(tin, hit.x / w, y, 0.0);
    }
    if (d.x <= 0.0) {
        return miss;
    }
    return vec4f(tin, 1.0 - hit.y / w, y, 1.0);
}

fn transition(uv: vec2f) -> vec4f {
    let progress = uniforms.progress;
    let w = frame_ratio();
    let turned = progress * progress * (3.0 - 2.0 * progress);
    var c = cos(0.5 * PI * turned);
    var s = sin(0.5 * PI * turned);
    if (progress >= 1.0) {
        c = 0.0;
        s = 1.0;
    }
    // 0 at both ends, for exact images and hard edges there.
    var motion = sin(PI * progress);
    if (progress <= 0.0 || progress >= 1.0) {
        motion = 0.0;
    }
    let zoom = 1.0 + UNZOOM * motion;

    // The front of the box is the screen: the camera keeps it framed, pulling back mid-turn.
    let eye = vec3f(0.5 * w, 0.5, -0.8 * max(w, 1.0) / PERSP);
    let sp = (vec2f(uv.x, 1.0 - uv.y) - 0.5) * zoom + 0.5;
    let dir = vec3f(sp.x * w, sp.y, 0.0) - eye;

    let px = EDGE * zoom * min(10.0 * motion, 1.0);
    let shade = vec2f(1.0 - SHADING * (1.0 - c), 1.0 - SHADING * (1.0 - s));

    var front = vec4f(0.0, 0.0, 0.0, 0.0);
    let b = hit_box(eye, dir, w, c, s);
    if (b.x > 0.0) {
        let outgoing = b.w < 0.5;
        let image = face_color(b.yz, b.w);
        var cover = 1.0;
        if (px > 0.0) {
            let e = px * b.x;
            let normal = select(vec3f(-c, 0.0, -s), vec3f(s, 0.0, -c), outgoing);
            let fore = max(abs(dot(normal, normalize(dir))), 0.05);
            let edge = select(b.y, 1.0 - b.y, outgoing);
            cover = clamp(min(b.z, 1.0 - b.z) / e, 0.0, 1.0) * clamp(edge * w * fore / e, 0.0, 1.0);
        }
        let lit = vec4f(image.rgb * select(shade.y, shade.x, outgoing), image.a);
        // Where the box covers the pixel, nothing behind it shows: the exact image at both ends.
        if (cover >= 1.0 && image.a >= 1.0) {
            return lit;
        }
        front = lit * cover;
    }

    var ground = vec4f(0.0, 0.0, 0.0, 0.0);
    let h = 0.005 * FLOATING;
    if (dir.y < 0.0 && motion > 0.0) {
        let floor_at = eye + dir * (-(eye.y + h) / dir.y);
        let r = hit_box(vec3f(eye.x, -2.0 * h - eye.y, eye.z), vec3f(dir.x, -dir.y, dir.z), w, c, s);
        if (r.x > 0.0) {
            let image = face_color(r.yz, r.w);
            let strength = REFLECTION * (1.0 - r.z) * (1.0 - r.z);
            ground = vec4f(image.rgb * select(shade.y, shade.x, r.w < 0.5), image.a) * strength;
        }
        let q = floor_at.xz - vec2f(0.5 * w, 0.5 * w);
        let l = vec2f(q.x * c + q.y * s, -q.x * s + q.y * c);
        let soft_width = 0.03 + 1.5 * h;
        var shadow = SHADING * 0.7 * exp(-length(max(abs(l) - vec2f(0.5 * w, 0.5 * w), vec2f(0.0, 0.0))) / soft_width);
        // Only as opaque as the bottom of the nearest face.
        let bottom = l + vec2f(0.5 * w, 0.5 * w);
        if (l.y < l.x) {
            shadow = shadow * face_color(vec2f(clamp(bottom.x / w, 0.0, 1.0), 0.0), 0.0).a;
        } else {
            shadow = shadow * face_color(vec2f(clamp(1.0 - bottom.y / w, 0.0, 1.0), 0.0), 1.0).a;
        }
        ground = (ground * (1.0 - shadow) + vec4f(0.0, 0.0, 0.0, shadow)) * min(6.0 * motion, 1.0);
    }
    return front + ground * (1.0 - front.a);
}
