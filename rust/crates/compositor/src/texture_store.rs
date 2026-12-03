use std::collections::HashMap;

use gpu::wgpu;

pub struct StoredTexture {
    texture: wgpu::Texture,
    version: u64,
}

impl StoredTexture {
    pub fn texture(&self) -> &wgpu::Texture {
        &self.texture
    }

    /// Changes whenever the texture is stored or written again.
    pub fn version(&self) -> u64 {
        self.version
    }
}

#[derive(Default)]
pub struct TextureStore {
    textures: HashMap<String, StoredTexture>,
    versions: u64,
}

// A texture let go of is destroyed rather than dropped: on the web, a dropped texture keeps its GPU
// memory until the page's garbage collector runs, and video frames replace textures many times a
// second. Work already submitted that reads it still finishes first.
impl TextureStore {
    /// Stores `texture` for `id` and destroys the texture stored before, so `texture` must be a new one.
    pub fn upsert(&mut self, id: String, texture: wgpu::Texture) {
        self.versions += 1;
        let stored = StoredTexture {
            texture,
            version: self.versions,
        };
        if let Some(previous) = self.textures.insert(id, stored) {
            previous.texture.destroy();
        }
    }

    /// Notes that the texture stored for `id` was written again in place.
    pub fn rewritten(&mut self, id: &str) {
        self.versions += 1;
        if let Some(stored) = self.textures.get_mut(id) {
            stored.version = self.versions;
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
