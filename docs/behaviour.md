# Behaviour notes

What newer changes do, exactly: the rule, a result to compare with, and the test that holds it. For anyone who builds the same behaviour somewhere else or checks that it still works. Newest first; the full list of features is in [features.md](features.md).

| Change | Rule | Result to compare with | Test |
|---|---|---|---|
| Snap to words | The start of each word a caption shows is a snap point, on whole frames, for moving, trimming, markers and the playhead. A word pulls at most a quarter of the distance to the nearest other word, and never farther than the zoom's snap distance; words at the same moment in two captions count once. Not used: words without a heard time (spread evenly over the text, or typed in later), hidden captions, and those that move with the edit (their own, or of the voice clip that moves). | Words at 0, 0.4 and 0.8 s, far zoomed out: 0.05 s goes to 0, 0.32 s to 0.4, and 0.2 s stays. | `timeline/word-snap-points.test.ts` |
| Full disk (#2264) | A failed save because of a full disk is said in words, and tried again after 1, 2, 4, 8 and 16 s, then every 30 s until it works, also after the project is closed. The file on disk stays the last whole one. | An edit made with 0 bytes free is in the file by itself after room is made. | `core/managers/save-and-media.test.ts` “are retried while the disk is full, until it has room” |
| Turn handle in view (#2262) | The turn handle stands 24 px above a clip's box. When that is outside the preview by at most 48 px, it sits at the preview's edge, 10 px in (16 px for touch). Mask handles do not move. | 1920 × 1080 clip shown at 960 × 540 in a preview 558 px high: the handle is 10 px under the top. | `preview/components/transform-handles.test.tsx` |
| Turned text, flipped or stretched (#2261) | Text is stretched or mirrored in its own axes first and turned after that, as every other clip, flat and in 3D. The box around it is the same shape. | Text turned by 30° and stretched to twice its width: its letters lie along the box. | `text/render.test.ts` |
| Round gradients (#2260) | A round gradient that reaches the farthest corner has the corner on its ellipse: its half axes are the distances to the farthest sides × √2. | The background looks like its swatch; before, it was 29% smaller. | `gradients/gradients.test.ts` |

All paths are under `apps/web/src/`. A whole edit in a real browser, with the video that comes out checked, is the **Basics** workflow (`.github/scripts/basics.mjs`).
