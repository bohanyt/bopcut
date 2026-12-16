struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

struct EffectUniforms {
    resolution: vec2f,
    direction: vec2f,
    // The strength (0 changes nothing, 1 is the table's own color), then the color the table starts at.
    scalars: vec4f,
    // The color the table ends at, and how many steps it has.
    extra: vec4f,
}

@group(0) @binding(0) var input_texture: texture_2d<f32>;
// Bound with the texture; this pass reads the texel under each pixel directly.
@group(0) @binding(1) var input_sampler: sampler;
@group(1) @binding(0) var<uniform> uniforms: EffectUniforms;
// What each step of red, green and blue becomes, in rows: a long table does not fit in one.
@group(2) @binding(0) var table: texture_3d<f32>;

fn table_step(index: i32) -> vec3f {
    let width = i32(textureDimensions(table).x);
    return textureLoad(table, vec3i(index % width, index / width, 0), 0).rgb;
}

// Each channel is looked up by itself, mixed between its two nearest steps.
fn table_color(color: vec3f) -> vec3f {
    let last = i32(uniforms.extra.w) - 1;
    let position = color * f32(last);
    let low = clamp(vec3i(floor(position)), vec3i(0), vec3i(last));
    let high = min(low + vec3i(1), vec3i(last));
    let from_color = vec3f(table_step(low.r).r, table_step(low.g).g, table_step(low.b).b);
    let to_color = vec3f(table_step(high.r).r, table_step(high.g).g, table_step(high.b).b);
    return mix(from_color, to_color, position - vec3f(low));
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
