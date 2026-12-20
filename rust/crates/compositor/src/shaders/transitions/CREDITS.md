# Transition shader credits

The transition shaders in this folder (except `common.wgsl` and `crossfade.wgsl`) are ported from
[GL Transitions](https://github.com/gl-transitions/gl-transitions) from GLSL to WGSL. Each file keeps
its original author and licence in its header.

| Shader | Original | Author | Licence |
|---|---|---|---|
| `wipe.wgsl` | `transitions/DirectionalWipe.glsl` | gre | MIT |
| `circle.wgsl` | `transitions/CircleOpen.glsl` | gre | MIT |
| `cross_zoom.wgsl` | `transitions/CrossZoom.glsl` | rectalogic, ported by gre | MIT |
| `glitch.wgsl` | `transitions/GlitchMemories.glsl` | Gunnar Roth, based on work from natewave | MIT |
| `film_burn.wgsl` | `transitions/FilmBurn.glsl` | Anastasia Dunbar | MIT |
| `warp.wgsl` | `transitions/DirectionalWarp.glsl` | pschroen | MIT |
| `pixelize.wgsl` | `transitions/Pixelize.glsl` | gre, forked from benraziel | MIT |
| `ripple.wgsl` | `transitions/Ripple.glsl` | gre | MIT |
| `burn.wgsl` | `transitions/BurnThrough.glsl` | liubailin2020 | MIT |
| `cube.wgsl` | `transitions/Cube.glsl` | gre | MIT |

## GL Transitions licence

```
MIT License

Copyright (c) 2017-present gl-transitions contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
