// An even mix. Also drawn for a kind this version does not know, so such a transition still plays.
fn transition(uv: vec2f) -> vec4f {
    return mix(get_from(uv), get_to(uv), uniforms.progress);
}
