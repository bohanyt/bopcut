use std::collections::HashMap;

use gpu::wgpu;

/// A clip's mask feathered in the clip's own frame, kept while the mask texture and the feather stay
/// the same: the distance field behind a feather is the costliest part of a mask, and a still or a
/// moving clip does not need it again.
pub(crate) struct FeatheredMask {
    /// The version of the mask texture it was made from.
    pub version: u64,
    /// The feather in texture pixels, as bits.
    pub feather_bits: u32,
    /// The mask in the middle of a transparent margin: the distance field's input.
    pub padded: wgpu::Texture,
    pub feathered: wgpu::Texture,
}

/// Feathered masks by mask texture id. A texture let go of is destroyed when the next frame starts,
/// after the frame that may still read it was submitted.
#[derive(Default)]
pub(crate) struct FeatheredMasks {
    masks: HashMap<String, FeatheredMask>,
    retired: Vec<wgpu::Texture>,
}

impl FeatheredMasks {
    pub fn get(&self, id: &str) -> Option<&FeatheredMask> {
        self.masks.get(id)
    }

    /// Takes the kept mask for `id` out, to make it again in its textures or let it go.
    pub fn take(&mut self, id: &str) -> Option<FeatheredMask> {
        self.masks.remove(id)
    }

    pub fn insert(&mut self, id: String, mask: FeatheredMask) {
        if let Some(previous) = self.masks.insert(id, mask) {
            self.retire(previous);
        }
    }

    pub fn remove(&mut self, id: &str) {
        if let Some(mask) = self.masks.remove(id) {
            self.retire(mask);
        }
    }

    pub fn clear(&mut self) {
        let masks: Vec<FeatheredMask> = self.masks.drain().map(|(_, mask)| mask).collect();
        for mask in masks {
            self.retire(mask);
        }
    }

    pub fn retire(&mut self, mask: FeatheredMask) {
        self.retired.push(mask.padded);
        self.retired.push(mask.feathered);
    }

    /// Destroys the textures let go of before this frame.
    pub fn destroy_retired(&mut self) {
        for texture in self.retired.drain(..) {
            texture.destroy();
        }
    }
}

impl Drop for FeatheredMasks {
    fn drop(&mut self) {
        for mask in self.masks.values() {
            mask.padded.destroy();
            mask.feathered.destroy();
        }
        for texture in &self.retired {
            texture.destroy();
        }
    }
}
