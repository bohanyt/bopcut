# measure: what the pictures of a file say

Scene changes, the way of a point or a box, the shake of the camera. Each is a function that works in a worker of its own, beside the page. All of it is arithmetic of our own on small grey pictures: nothing is downloaded, and no graphics card is needed.

```js
import { findCuts, follow, measureShake, pathOf, shakeOf } from "./measure/measure.js";

const stop = new AbortController();
const more = { progress: (share) => …, signal: stop.signal };

const { cuts } = await findCuts("/media/PROJECT/ID", { from, to, ...more });
const way = await follow("/media/PROJECT/ID", { at: 5, x: 0.4, y: 0.2, width: 0.1, height: 0.2, from: 3, to: 9.5, ...more });
const { steps } = await measureShake("/media/PROJECT/ID", { from, to, ...more });
```

- **Times** are seconds of the file. **Places** are shares of its upright picture, 0 to 1 from the top left. **Turns** are degrees clockwise. `sure` goes from 0 to 1.
- `from` and `to` are the part to look at, else the whole file. `progress(share)` is told at most ten times a second. `signal` ends it at once, and the call fails with the signal's reason. What cannot be done fails with a sentence for a person.
- The page needs `mediabunny` in its import map, as for [`web/sources`](../sources/README.md), and the file a route with ranges.

## Scene changes

`{ cuts: [{ time, sure, lasts }] }`. `time` is the first picture of the new scene. One scene that becomes another little by little, or goes through black, has its middle as `time`, and `lasts` is about how many seconds it takes (else 0). Only what is at least half sure is told; with `faint: true` changes at once from 0.24 on are too, for somebody who chooses among them (`moments.shots`).

No scene change: a camera that swings, somebody who runs through, a flash of up to a third of a second, a lamp that goes on, a tremble.

## Following

`{ points: [{ time, x, y, width, height, size, turn, sure, seen }], lost: [[from, to], …] }`

- `at` is the moment of the pick, `x` and `y` the thing, `width` and `height` a box with that place in its middle. Without a box it takes what is around the point: a tenth of the picture, more where that is plain.
- It goes both ways from the pick, with up to 30 looks a second. `size` is 1 and `turn` 0 at the pick; `width` and `height` are the box at that moment, only when there was one.
- **Where it is not seen** a point is `{ time, seen: false, sure: 0 }`, and `lost` has the stretch, up to the moment it is seen again. It goes on looking, in the whole picture, and goes on when the thing is back. Of a thing that is partly hidden the rest says where it is; its size and turn stay then. At the edge of the picture it is seen as long as about half of it is in.
- It compares with the look at the pick, so it does not slide off little by little. When the look changes slowly (somebody turns, a sign lights up) later looks are remembered, too.
- A plain place is refused: there is nothing to hold on to.
- `known: { at, x, y }` is where the same thing was at an earlier moment. It is then found near the pick by how it looked there, and `size` and `turn` are counted from then. When nothing there looks like it, the pick stands alone.
- `pathOf(answer)` makes the short rows that [`place.follow`](../../place/README.md) takes back as `path`: `[time, x, y, size, turn]`, or `[time]` where it is not seen.

What it cannot do: tell two things apart that look the same, follow what looks quite different within a few pictures, or lean with a surface that turns away. Finding a face by itself, or knowing it from the side, needs a trained model and is left out.

### A face

`follow(address, { at, x, y, face: true, area, …more })` follows the nose of a face, with ten looks a second. The nose alone is lost behind a hand, and at a cut another thing can look like it. So the face around it, 2.5 times as wide and high, is remembered from the pick, too:

- A nose that is much like the picked one is enough. Else the face around it has to be itself: at least 0.58 alike, or 0.45 where the nose is still seen, and in its fine detail too (0.5, or 0.3), since large patches of light and dark that suit a face are on many a wall.
- Where it isn't, the face is looked for near its last place, and every third look in the whole picture, also a quarter larger or smaller. Another place has to be 0.15 more alike than the last one, with the nose on it.
- Until it is found the answer is that it isn't seen. After a cut that is at most three looks.

`area`, as `[left, top, width, height]` in shares, is the only part that is looked at: the small camera over a game. The picture is read larger for it, up to 1280 points. The places in the answer are those of the whole picture. A pick outside of it is refused.

## The shake

`{ steps: [{ time, x, y, turn, scale, sure }] }`, one for each picture: how it moved since the one before, about the middle of the picture. `x` is a share of its width, `y` of its height, `scale` is 1 for as near as before. The first is no move. Somebody who walks by does not count, as long as most of the picture is the place. At a scene change, and where the picture is plain, `sure` is 0 and the step is no move.

`shakeOf(answer)` makes the short rows that `place.stabilize` takes back as `shake`: `[time, x, y, turn, scale]`, or `[time]` where nobody knows how the picture moved. The way is smoothed there, and the drawer lays each picture where the smooth way has it (`steady` in [`web/gpu`](../gpu/README.md)): no other file is written.

## What is behind somebody

`findBehind(address, { from, to, ...more })` answers `{ picture, isSteady }`: a PNG of what the part shows most of the time, and whether the camera stood still. For each point it is the middle one of 25 moments of the part, so somebody who goes by is gone, and so is most of the noise. A short part is looked at with up to 12 seconds before and after it, as far as those show the same place from the same place. The picture is at most 1920 points on its longer side.

It stays what it is when the camera moves, only of no use then: `isSteady` is false when more than a fifth of the moments are off by over 0.15 % of the width. Somebody who stands in one place most of the time counts as the place. A box over somebody ([`looks.erase`](../../looks/README.md), `"fill":"behind"`) asks for it with `"needs":["plate"]`. The arithmetic is in [`behind.js`](behind.js), for the worker and for the server.

## The colors of one picture

`colorsText({ width, height, data })` of [`colors.js`](colors.js) writes a picture of at most 64 points a side as the text that a message takes as `colors` when it answered with `"needs":["colors"]`; `colorsOf(draw, width, height, size)` makes it small first. The package [`looks`](../../looks/README.md) finds the background of a green screen in it, and the tones of a picture. The picture is that of the file, without effects.

## How exact

Checked by [`blood/check/measure`](../../check/measure) on made-up films of 640 by 360 whose true ways are known, with noise, written as files and read again (workflow `blood-measure`). The largest errors, in points of those films:

| | the largest error | on average |
|---|---|---|
| a sign that goes, grows and turns (MP4, WebM, a file that is turned) | 0.4 points, 2 % of its size, 0.8 degrees | 0.15 |
| the same in a film twice as large | 0.2 | 0.07 |
| it gets darker and paler, with much noise | 0.4 | 0.09 |
| it goes behind a post for a second | 0.3 while it is seen, and it is said when it isn't | 0.1 |
| it leaves the picture and comes in elsewhere | 0.4 | 0.1 |
| something like it passes in front | 0.3; 2.4 while half of it is hidden | 0.05 |
| its look becomes another one within 3 seconds | 3.0 | 1.6 |
| the nose of a face that talks, turns and comes nearer | 2.2 | 0.5 |
| the same: it goes behind something and comes back elsewhere, or the film cuts away and back | 1.3; never seen while it is gone | 0.3 |
| the same in a small camera over a game | 0.1 | 0.03 |
| the shake, from one picture to the next | 0.21, a quarter of the picture hidden by somebody who goes by included | 0.09 |
| the way the steps add up to, over 2 to 3 seconds | 0.5 held by hand; 3.2 over a swing of 800 points | |
| scene changes: 4 cuts, a slow change, one through black | the picture itself; 2 pictures; 8 pictures | none missing, none too many |

On a computer without a graphics card one picture takes 8 to 37 ms with following, 20 ms with the shake, 6 ms with scene changes, most of it for reading the film. The page is not held up.

| file | holds |
|---|---|
| `measure.js` | the calls of a page |
| `jobs.js` | the three kinds of measuring from the first picture to the last, and both ways from a pick; the server uses it too (`server/measure.js`, with pictures from FFmpeg) |
| `worker.js` | reads the frames in a page |
| `small.js` | a frame as a small grey picture |
| `match.js` | finds a patch of one picture in another |
| `follow.js`, `shake.js`, `cuts.js` | the three kinds of measuring |
| `face.js` | follows a face by its nose |
