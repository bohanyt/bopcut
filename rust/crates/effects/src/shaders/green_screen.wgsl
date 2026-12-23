struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

struct EffectUniforms {
    resolution: vec2f,
    direction: vec2f,
    // The key color (red, green, blue) and the similarity, each from 0 to 1.
    scalars: vec4f,
    // Edge softness and spill removal, from 0 to 1, and 1 to show the mask.
    extra: vec4f,
}

@group(0) @binding(0) var input_texture: texture_2d<f32>;
// Bound with the texture; this pass reads texels directly.
@group(0) @binding(1) var input_sampler: sampler;
@group(1) @binding(0) var<uniform> uniforms: EffectUniforms;

// Added to the luma the chroma is measured against: a darker part of the screen counts as screen,
// without the noise of a black shirt counting as color.
const LUMA_FLOOR: f32 = 0.6;
// The chroma direction of skin, of every tone. Skin and fair hair mixed with the screen at an edge
// lie between it and the key.
const SKIN: vec2f = vec2f(-0.6, 0.8);
// A key with less chroma than this is black, white or gray: it has no hue to look for.
const GRAY: f32 = 0.05;

fn luma_of(color: vec3f) -> f32 {
    return dot(color, vec3f(0.2126, 0.7152, 0.0722));
}

// Blue and red difference (Rec. 709): 0 for gray.
fn chroma_of(color: vec3f) -> vec2f {
    let luma = luma_of(color);
    return vec2f((color.b - luma) / 1.8556, (color.r - luma) / 1.5748);
}

// How far a chroma lies to the side of a direction.
fn side_of(direction: vec2f, chroma: vec2f) -> f32 {
    return direction.x * chroma.y - direction.y * chroma.x;
}

// The chain holds premultiplied color; the key works on straight color.
@fragment
fn fragment_main(input: VertexOutput) -> @location(0) vec4f {
    let at = vec2i(floor(input.position.xy));
    let texel = textureLoad(input_texture, at, 0);
    if (texel.a <= 0.0) {
        return vec4f(0.0, 0.0, 0.0, 0.0);
    }
    let key = uniforms.scalars.rgb;
    let similarity = uniforms.scalars.w;
    let softness = uniforms.extra.x;
    let spill = uniforms.extra.y;
    let show_mask = uniforms.extra.z;

    let key_chroma = chroma_of(key);
    let key_strength = length(key_chroma);
    // A black, white or gray background goes by how far each pixel is from it, in any channel.
    if (key_strength < GRAY) {
        let own = texel.rgb / texel.a;
        let away = abs(own - key);
        let farthest = max(away.r, max(away.g, away.b));
        let kept = clamp((farthest - 0.4 * similarity) / max(0.3 * softness, 0.02), 0.0, 1.0);
        if (show_mask > 0.5) {
            return vec4f(vec3f(kept * texel.a), texel.a);
        }
        // An edge pixel is part background: that part is taken out of its color.
        let unmixed = clamp((own - (1.0 - kept) * key) / max(kept, 0.001), vec3f(0.0), vec3f(1.0));
        return vec4f(unmixed * kept * texel.a, kept * texel.a);
    }
    let key_direction = key_chroma / key_strength;

    // Video stores color at half the size: the mask reads the pixels around too, so its edge does not
    // follow those blocks.
    let last = vec2i(textureDimensions(input_texture)) - vec2i(1);
    var around = vec4f(0.0);
    for (var y = -1; y <= 1; y++) {
        for (var x = -1; x <= 1; x++) {
            let weight = f32((2 - abs(x)) * (2 - abs(y)));
            around += weight * textureLoad(input_texture, clamp(at + vec2i(x, y), vec2i(0), last), 0);
        }
    }
    let smoothed = around.rgb / max(around.a, 0.0001);
    let smoothed_chroma = chroma_of(smoothed);

    // 1 on the screen and 0 for a color of another hue. Measured against the luma, so a fold or a
    // shadow on the screen is still the screen.
    let hue_match = max(0.0, dot(smoothed_chroma, key_direction) - 0.5 * abs(side_of(key_direction, smoothed_chroma)));
    let screen = hue_match / key_strength * (luma_of(key) + LUMA_FLOOR) / (luma_of(smoothed) + LUMA_FLOOR);
    let gone_from = 1.0 - 0.9 * similarity;
    let kept_to = gone_from * (1.0 - softness);
    let alpha = 1.0 - clamp((screen - kept_to) / max(gone_from - kept_to, 0.04), 0.0, 1.0);
    if (show_mask > 0.5) {
        return vec4f(vec3f(alpha * texel.a), texel.a);
    }

    // How much light of the key color the pixel itself holds: the screen seen through an edge, or its
    // reflection on the subject. Taken out of the color, not only turned gray.
    let color = texel.rgb / texel.a;
    let chroma = chroma_of(color);
    let along = dot(chroma, key_direction);
    let across = side_of(key_direction, chroma);
    let skin_side = select(-1.0, 1.0, side_of(key_direction, SKIN) >= 0.0);
    let toward_skin = clamp(across * skin_side, 0.0, 0.1);
    let near_key = clamp((along - 0.25 * abs(across)) / (key_strength * 0.08), 0.0, 1.0);
    let light = clamp(
        max(along - 0.2 * abs(across), near_key * (along + 0.4 * toward_skin)) / key_strength,
        0.0,
        1.0,
    );
    // An edge the screen shows through always loses it; spill removal is for the rest.
    let removed = max(light * spill, min(light, 1.0 - alpha));
    // What is left of an edge pixel gets its brightness back; on the subject only a part.
    let restored = min(min(removed, max(1.0 - alpha, 0.45)), 0.9);
    let subject = clamp((color - removed * key) / (1.0 - restored), vec3f(0.0), vec3f(1.0));
    let coverage = alpha * texel.a;
    return vec4f(subject * coverage, coverage);
}
