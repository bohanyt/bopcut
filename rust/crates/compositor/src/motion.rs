//! Motion blur: a layer that moves while the shutter is open is drawn at several moments, averaged.

use bytemuck::{Pod, Zeroable};

use crate::frame::{LayerDescriptor, QuadTransformDescriptor};

/// The moments one pass of `shaders/motion.wgsl` can average.
pub(crate) const MOTION_MOMENTS: usize = 64;

/// `Moment` in `shaders/motion.wgsl`.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq, Pod, Zeroable)]
pub(crate) struct MomentUniform {
    center: [f32; 2],
    size: [f32; 2],
    cos_rotation: f32,
    sin_rotation: f32,
    opacity: f32,
    _padding: f32,
}

/// `MotionUniforms` in `shaders/motion.wgsl`.
#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
pub(crate) struct MotionUniformBuffer {
    resolution: [f32; 2],
    count: f32,
    alpha_scale: f32,
    moments: [MomentUniform; MOTION_MOMENTS],
}

impl MotionUniformBuffer {
    pub(crate) fn new(
        moments: &[LayerDescriptor],
        width: u32,
        height: u32,
        alpha_scale: f32,
    ) -> Self {
        let moments = spread(moments);
        let mut uniforms = Self {
            resolution: [width as f32, height as f32],
            count: moments.len() as f32,
            alpha_scale,
            moments: [MomentUniform::zeroed(); MOTION_MOMENTS],
        };
        for (uniform, moment) in uniforms.moments.iter_mut().zip(moments) {
            *uniform = moment_uniform(&moment.transform, moment.opacity);
        }
        uniforms
    }
}

fn moment_uniform(quad: &QuadTransformDescriptor, opacity: f32) -> MomentUniform {
    let (sin, cos) = quad.rotation_degrees.to_radians().sin_cos();
    let signed = |length: f32, flipped: bool| if flipped { -length } else { length };
    MomentUniform {
        center: [quad.center_x, quad.center_y],
        size: [
            signed(quad.width, quad.flip_x),
            signed(quad.height, quad.flip_y),
        ],
        cos_rotation: cos,
        sin_rotation: sin,
        opacity,
        _padding: 0.0,
    }
}

/// At most as many moments as one pass averages, evenly from all of them.
fn spread(moments: &[LayerDescriptor]) -> Vec<&LayerDescriptor> {
    if moments.len() <= MOTION_MOMENTS {
        return moments.iter().collect();
    }
    (0..MOTION_MOMENTS)
        .map(|index| &moments[index * moments.len() / MOTION_MOMENTS])
        .collect()
}

/// Whether the layer is the same plain picture at every moment, only placed elsewhere or more or less
/// see-through: one pass then draws all of them.
pub(crate) fn same_picture(layer: &LayerDescriptor) -> bool {
    layer.motion.iter().all(|moment| {
        moment.texture_id == layer.texture_id
            && moment.effect_pass_groups.is_empty()
            && moment.masks.is_empty()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::BlendMode;

    fn layer(texture_id: &str, center_x: f32) -> LayerDescriptor {
        LayerDescriptor {
            texture_id: texture_id.to_string(),
            transform: QuadTransformDescriptor {
                center_x,
                center_y: 5.0,
                width: 10.0,
                height: 4.0,
                rotation_degrees: 90.0,
                flip_x: true,
                flip_y: false,
            },
            opacity: 0.5,
            blend_mode: BlendMode::Normal,
            effect_pass_groups: Vec::new(),
            masks: Vec::new(),
            motion: Vec::new(),
        }
    }

    #[test]
    fn a_moment_holds_its_place_and_its_flips() {
        let uniforms = MotionUniformBuffer::new(&[layer("a", 1.0), layer("a", 3.0)], 20, 10, 1.0);
        assert_eq!(uniforms.count, 2.0);
        assert_eq!(uniforms.resolution, [20.0, 10.0]);
        assert_eq!(uniforms.moments[1].center, [3.0, 5.0]);
        assert_eq!(uniforms.moments[1].size, [-10.0, 4.0]);
        assert!(uniforms.moments[1].cos_rotation.abs() < 1.0e-6);
        assert!((uniforms.moments[1].sin_rotation - 1.0).abs() < 1.0e-6);
        assert_eq!(uniforms.moments[1].opacity, 0.5);
        assert_eq!(uniforms.moments[2], MomentUniform::zeroed());
    }

    #[test]
    fn more_moments_than_a_pass_takes_are_thinned_over_all_of_them() {
        let moments: Vec<_> = (0..130).map(|index| layer("a", index as f32)).collect();
        let uniforms = MotionUniformBuffer::new(&moments, 20, 10, 1.0);
        assert_eq!(uniforms.count, MOTION_MOMENTS as f32);
        assert_eq!(uniforms.moments[0].center[0], 0.0);
        assert_eq!(uniforms.moments[32].center[0], 65.0);
        assert_eq!(uniforms.moments[63].center[0], 127.0);
    }

    #[test]
    fn another_picture_or_a_mask_at_a_moment_is_drawn_moment_by_moment() {
        let mut moving = layer("a", 0.0);
        moving.motion = vec![layer("a", 0.0), layer("a", 1.0)];
        assert!(same_picture(&moving));
        moving.motion.push(layer("b", 2.0));
        assert!(!same_picture(&moving));
    }

    #[test]
    fn the_uniforms_fit_the_shader() {
        // 16 bytes, then 64 moments of 32.
        assert_eq!(std::mem::size_of::<MotionUniformBuffer>(), 16 + 64 * 32);
    }
}
