use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::BlendMode;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameDescriptor {
    pub width: u32,
    pub height: u32,
    pub clear: CanvasClearDescriptor,
    pub items: Vec<FrameItemDescriptor>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasClearDescriptor {
    pub color: [f32; 4],
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum FrameItemDescriptor {
    Layer(LayerDescriptor),
    SceneEffect {
        effect_pass_groups: Vec<Vec<EffectPassDescriptor>>,
    },
    /// Two clips mixed by a transition shader, drawn where `to` would be drawn (transitions.rs).
    Transition(TransitionDescriptor),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransitionDescriptor {
    /// The clip before the cut, as it would be drawn alone at this time.
    pub from: LayerDescriptor,
    /// The clip after the cut, as it would be drawn alone; the result is blended with its blend mode.
    pub to: LayerDescriptor,
    /// The kind (transitions.rs); one this version does not know is drawn as a crossfade.
    pub kind: String,
    /// 0 at the start of the transition, 1 at its end, eased.
    pub progress: f32,
    /// The kind's settings in its order; missing ones take the kind's defaults.
    #[serde(default)]
    pub params: Vec<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayerDescriptor {
    pub texture_id: String,
    pub transform: QuadTransformDescriptor,
    pub opacity: f32,
    pub blend_mode: BlendMode,
    #[serde(default)]
    pub effect_pass_groups: Vec<Vec<EffectPassDescriptor>>,
    /// The masks that cut the layer, in order.
    #[serde(default)]
    pub masks: Vec<LayerMaskDescriptor>,
    /// Motion blur: the layer at each moment its frame is open, drawn averaged instead of as it is
    /// here. Their blend modes and moments are not read. None for a layer that stands still.
    #[serde(default)]
    pub motion: Vec<LayerDescriptor>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuadTransformDescriptor {
    pub center_x: f32,
    pub center_y: f32,
    pub width: f32,
    pub height: f32,
    pub rotation_degrees: f32,
    pub flip_x: bool,
    pub flip_y: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayerMaskDescriptor {
    pub texture_id: String,
    /// Where the mask texture sits on the frame. With a transform, the texture is drawn in the clip's
    /// own frame and placed like the clip; without one, it covers the whole frame.
    #[serde(default)]
    pub transform: Option<QuadTransformDescriptor>,
    pub feather: f32,
    pub inverted: bool,
    #[serde(default)]
    pub mode: MaskMode,
}

/// What a mask does to what the masks before it leave of the layer. The first one has none before it:
/// it leaves its own shape, or with `Subtract` all but its shape.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MaskMode {
    /// Its shape shows as well.
    #[default]
    Add,
    /// Its shape is cut out.
    Subtract,
    /// Only what lies in its shape too stays.
    Intersect,
}

impl LayerMaskDescriptor {
    /// Whether the mask stands for what lies outside its shape: cutting a shape out leaves the same as
    /// keeping only what is outside it.
    pub(crate) fn outside(&self) -> bool {
        self.inverted != (self.mode == MaskMode::Subtract)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EffectPassDescriptor {
    pub shader: String,
    pub uniforms: HashMap<String, EffectUniformValueDescriptor>,
    /// The stored table of colors the pass reads (a LUT, curves).
    #[serde(default)]
    pub table: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged)]
pub enum EffectUniformValueDescriptor {
    Number(f32),
    Vector(Vec<f32>),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CanvasTextureDescriptor {
    pub id: String,
    pub width: u32,
    pub height: u32,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn outside(mode: MaskMode, inverted: bool) -> bool {
        LayerMaskDescriptor {
            texture_id: "mask".to_string(),
            transform: None,
            feather: 0.0,
            inverted,
            mode,
        }
        .outside()
    }

    #[test]
    fn cutting_a_shape_out_keeps_what_is_outside_it() {
        assert!(!outside(MaskMode::default(), false));
        assert!(outside(MaskMode::Subtract, false));
        assert!(!outside(MaskMode::Subtract, true));
        assert!(!outside(MaskMode::Intersect, false));
        assert!(outside(MaskMode::Intersect, true));
    }
}
