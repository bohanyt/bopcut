use std::collections::HashMap;

use gpu::wgpu;

pub struct StoredTexture {
    texture: wgpu::Texture,
}

impl StoredTexture {
    pub fn new(texture: wgpu::Texture) -> Self {
        Self { texture }
    }

    pub fn texture(&self) -> &wgpu::Texture {
        &self.texture
    }
}

#[derive(Default)]
pub struct TextureStore {
    textures: HashMap<String, StoredTexture>,
}

// A texture let go of is destroyed rather than dropped: on the web, a dropped texture keeps its GPU
// memory until the page's garbage collector runs, and video frames replace textures many times a
// second. Work already submitted that reads it still finishes first.
impl TextureStore {
    /// Stores `texture` for `id` and destroys the texture stored before, so `texture` must be a new one.
    pub fn upsert(&mut self, id: String, texture: wgpu::Texture) {
        if let Some(previous) = self.textures.insert(id, StoredTexture::new(texture)) {
            previous.texture.destroy();
        }
    }

    pub fn get(&self, id: &str) -> Option<&StoredTexture> {
        self.textures.get(id)
    }

    pub fn remove(&mut self, id: &str) {
        if let Some(stored) = self.textures.remove(id) {
            stored.texture.destroy();
        }
    }
}

impl Drop for TextureStore {
    fn drop(&mut self) {
        for stored in self.textures.values() {
            stored.texture.destroy();
        }
    }
}
