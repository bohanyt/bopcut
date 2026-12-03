struct VertexOutput {
    @builtin(position) position: vec4f,
    @location(0) tex_coord: vec2f,
}

struct DownsampleUniforms {
    output_size: vec2f,
    source_size: vec2f,
}

@group(0) @binding(0) var input_texture: texture_2d<f32>;
// Bound with the texture; this pass reads texels directly.
@group(0) @binding(1) var input_sampler: sampler;
@group(1) @binding(0) var<uniform> uniforms: DownsampleUniforms;

// Shrinks the source for a wide blur: each output texel is the average of the block of source
// texels it covers. The blocks split the source exactly, so the smaller copy lines up with the
// source when it is stretched back.
fn block_average(position: vec4f, premultiply: bool) -> vec4f {
    let output_size = vec2u(uniforms.output_size);
    let source_size = vec2u(uniforms.source_size);
    let texel = vec2u(floor(position.xy));
    let start = texel * source_size / output_size;
    let end = (texel + vec2u(1u, 1u)) * source_size / output_size;

    var sum = vec4f(0.0, 0.0, 0.0, 0.0);
    for (var y = start.y; y < end.y; y = y + 1u) {
        for (var x = start.x; x < end.x; x = x + 1u) {
            let value = textureLoad(input_texture, vec2i(i32(x), i32(y)), 0);
            if (premultiply) {
                sum = sum + vec4f(value.rgb * value.a, value.a);
            } else {
                sum = sum + value;
            }
        }
    }
    let count = f32((end.x - start.x) * (end.y - start.y));
    return sum / count;
}

// From the chain's source, in straight color: premultiplied first, so transparent texels add no color.
@fragment
fn downsample_premultiply_main(input: VertexOutput) -> @location(0) vec4f {
    return block_average(input.position, true);
}

// From passes that already ran at full size, in premultiplied color (a glow's bright parts).
@fragment
fn downsample_main(input: VertexOutput) -> @location(0) vec4f {
    return block_average(input.position, false);
}
