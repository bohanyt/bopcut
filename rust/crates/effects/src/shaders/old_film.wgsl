struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

struct EffectUniforms {
    resolution: vec2f,
    direction: vec2f,
    // How much the colors have faded (0 to 1), how worn the film is (0 to 1), the frame's seed, and the
    // texels of one pixel of a frame whose short side is 1080.
    scalars: vec4f,
    extra: vec4f,
}

@group(0) @binding(0) var input_texture: texture_2d<f32>;
@group(0) @binding(1) var input_sampler: sampler;
@group(1) @binding(0) var<uniform> uniforms: EffectUniforms;

const SCRATCHES: i32 = 3;
// A scratch runs on through this many frames of film.
const SCRATCH_FRAMES: i32 = 7;
// The side of a square that holds at most one speck of dust.
const DUST_CELL: f32 = 150.0;

// PCG-style hash from 0 to 1: the same frame always gets the same wear, on every graphics card.
fn hash(x: i32, y: i32, seed: i32) -> f32 {
    var v = vec3u(bitcast<u32>(x), bitcast<u32>(y), bitcast<u32>(seed));
    v = v * 1664525u + vec3u(1013904223u);
    v.x = v.x + v.y * v.z;
    v.y = v.y + v.z * v.x;
    v.z = v.z + v.x * v.y;
    v = v ^ (v >> vec3u(16u));
    v.x = v.x + v.y * v.z;
    return f32(v.x) / 4294967295.0;
}

// Random values on a line, blended between: 0 to 1.
fn wander(at: f32, seed: i32) -> f32 {
    let cell = i32(floor(at));
    let f = fract(at);
    return mix(hash(cell, 7, seed), hash(cell + 1, 7, seed), f * f * (3.0 - 2.0 * f));
}

@fragment
fn fragment_main(input: VertexOutput) -> @location(0) vec4f {
    let faded = uniforms.scalars.x;
    let wear = uniforms.scalars.y;
    let frame = i32(uniforms.scalars.z);
    let unit = max(uniforms.scalars.w, 1e-3);

    // The film does not lie still in the gate.
    let weave = (vec2f(hash(1, 1, frame), hash(2, 1, frame)) - vec2f(0.5, 0.5)) * vec2f(2.0, 5.0) * wear * unit;
    let texel = textureSampleLevel(input_texture, input_sampler, (input.position.xy + weave) / uniforms.resolution, 0.0);
    if (texel.a <= 0.0) {
        return vec4f(0.0, 0.0, 0.0, 0.0);
    }
    var color = texel.rgb / texel.a;

    // Faded: less color and a warm tint, with blacks that are not black any more.
    let luma = dot(color, vec3f(0.2126, 0.7152, 0.0722));
    let warm = vec3f(0.07, 0.055, 0.035) + luma * vec3f(0.95, 0.83, 0.64);
    color = mix(color, mix(color, warm, 0.85), faded);

    // In pixels of a frame whose short side is 1080, whatever the size it is drawn at.
    let at = input.position.xy / unit;
    let width = uniforms.resolution.x / unit;

    // The lamp flickers, and the edges get less of it.
    let from_middle = length(input.position.xy / uniforms.resolution * 2.0 - vec2f(1.0, 1.0));
    color = color * (1.0 + (hash(3, 1, frame) - 0.5) * 0.16 * wear);
    color = color * (1.0 - 0.35 * faded * smoothstep(0.6, 1.5, from_middle));
    color = color + (hash(i32(floor(at.x / 1.5)), i32(floor(at.y / 1.5)), frame) - 0.5) * 0.14 * wear;

    for (var i = 0; i < SCRATCHES; i = i + 1) {
        let turn = (frame + i * 3) / SCRATCH_FRAMES;
        let seed = turn * 16 + i;
        if (hash(4, i, seed) < 0.75 * wear) {
            let x = (0.05 + 0.9 * hash(5, i, seed)) * width + (wander(at.y / 260.0 + f32(i), seed) - 0.5) * 6.0 + (hash(6, i, frame) - 0.5) * 3.0;
            let line = 1.0 - smoothstep(0.4, 1.6, abs(at.x - x));
            // Not from top to bottom: it comes and goes.
            let shown = smoothstep(0.35, 0.6, wander(at.y / 190.0, seed + 101));
            color = color + select(-0.3, 0.38, hash(7, i, seed) > 0.4) * line * shown;
        }
    }

    // One speck in some of the squares, a different one in every frame.
    let cell = vec2i(floor(at / DUST_CELL));
    if (hash(cell.x, cell.y, frame * 8 + 11) < 0.09 * wear) {
        let radius = 1.5 + 5.0 * pow(hash(cell.x, cell.y, frame * 8 + 12), 3.0);
        let place = vec2f(hash(cell.x, cell.y, frame * 8 + 13), hash(cell.x, cell.y, frame * 8 + 14));
        let from_speck = at - (vec2f(cell) + 0.1 + 0.8 * place) * DUST_CELL;
        // Longer one way than the other, turned any way, and not quite round.
        let turn = hash(cell.x, cell.y, frame * 8 + 15) * 3.1416;
        let along = vec2f(from_speck.x * cos(turn) + from_speck.y * sin(turn), from_speck.y * cos(turn) - from_speck.x * sin(turn));
        let ragged = 1.0 + 0.35 * sin(atan2(along.y, along.x + 1e-4) * 3.0 + turn * 5.0);
        let speck = 1.0 - smoothstep(0.7, 1.15, length(along * vec2f(0.55, 1.0)) / (radius * ragged));
        color = mix(color, vec3f(select(0.06, 0.92, hash(cell.x, cell.y, frame * 8 + 16) > 0.55)), 0.8 * speck);
    }

    return vec4f(clamp(color, vec3f(0.0), vec3f(1.0)) * texel.a, texel.a);
}
