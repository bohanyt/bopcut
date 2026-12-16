struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

struct EffectUniforms {
    resolution: vec2f,
    direction: vec2f,
    // The strength (0 changes nothing, 1 is the table's own color), then the color the table starts at.
    scalars: vec4f,
    // The color the table ends at.
    extra: vec4f,
}

@group(0) @binding(0) var input_texture: texture_2d<f32>;
// Bound with the texture; this pass reads the texel under each pixel directly.
@group(0) @binding(1) var input_sampler: sampler;
@group(1) @binding(0) var<uniform> uniforms: EffectUniforms;
// The color for each step of red (x), green (y) and blue (z).
@group(2) @binding(0) var table: texture_3d<f32>;

// The table's color between its steps: the cell around it is cut into six tetrahedra, and the four
// corners of the one it is in are mixed. Along the gray axis only grays are mixed, so grays stay gray.
fn table_color(color: vec3f) -> vec3f {
    let last = vec3i(textureDimensions(table)) - vec3i(1);
    let position = color * vec3f(last);
    let low = clamp(vec3i(floor(position)), vec3i(0), last);
    let high = min(low + vec3i(1), last);
    let part = position - vec3f(low);

    // From the low corner to the high one, stepping first along the channel that is furthest into the cell.
    var first = vec3i(1, 0, 0);
    var second = vec3i(1, 1, 0);
    var order = vec3f(part.r, part.g, part.b);
    if (part.r > part.g) {
        if (part.g > part.b) {
            // Red, green, blue.
        } else if (part.r > part.b) {
            second = vec3i(1, 0, 1);
            order = vec3f(part.r, part.b, part.g);
        } else {
            first = vec3i(0, 0, 1);
            second = vec3i(1, 0, 1);
            order = vec3f(part.b, part.r, part.g);
        }
    } else if (part.b > part.g) {
        first = vec3i(0, 0, 1);
        second = vec3i(0, 1, 1);
        order = vec3f(part.b, part.g, part.r);
    } else if (part.b > part.r) {
        first = vec3i(0, 1, 0);
        second = vec3i(0, 1, 1);
        order = vec3f(part.g, part.b, part.r);
    } else {
        first = vec3i(0, 1, 0);
        order = vec3f(part.g, part.r, part.b);
    }
    return (1.0 - order.x) * textureLoad(table, low, 0).rgb
        + (order.x - order.y) * textureLoad(table, min(low + first, high), 0).rgb
        + (order.y - order.z) * textureLoad(table, min(low + second, high), 0).rgb
        + order.z * textureLoad(table, high, 0).rgb;
}

// The chain holds premultiplied color; the table is for straight color.
@fragment
fn fragment_main(input: VertexOutput) -> @location(0) vec4f {
    let texel = textureLoad(input_texture, vec2i(floor(input.position.xy)), 0);
    if (texel.a <= 0.0) {
        return vec4f(0.0, 0.0, 0.0, 0.0);
    }
    let start = uniforms.scalars.yzw;
    let end = uniforms.extra.xyz;
    let color = texel.rgb / texel.a;
    let looked_up = table_color(clamp((color - start) / (end - start), vec3f(0.0), vec3f(1.0)));
    let mixed = mix(color, clamp(looked_up, vec3f(0.0), vec3f(1.0)), uniforms.scalars.x);
    return vec4f(clamp(mixed, vec3f(0.0), vec3f(1.0)) * texel.a, texel.a);
}
