# Agent guide: Visual tools

Part of the [bopcut agent guide](../../AGENT.md): designed text in one op, subject cutout, upscaling, removing a logo or timestamp, camera shake, motion blur, split layout, face following, transitions, freeze frames, quote cards and Lottie animations.

## Designed text in one op

Before you build a title, a name tag or a call to follow out of text, shapes and keyframes, look at the [templates](compounds.md#templates): `list_templates` (CLI `templates`) lists ready-made designs, and one op places one, filled in and animated, for the frame of the timeline:

```json
{"op":"template","template":"margin-name","agent_id":"guest","start":12.4,"duration":4,"fields":{"title":"Sari Wulandari","subtitle":"Marine biologist"}}
```

The person fills them in and changes them in the editor too. Build by hand what none of them is for.

## Subject cutout

`cutout` cuts the subject (a person) out of a video, or a range of it, into a WebM with a transparent background that lines up with it. Out of a picture it makes a PNG with a transparent background. On a track above the original clip, it keeps the subject in front of text, graphics or 3D models on the tracks between the two, such as a title behind the speaker.

- **The command:** bopcut ships no matting model. Set `BOPENCUT_CUTOUT` to a command you install, for example in `apps/web/.env.local`. Without it, `cutout` says what to set and MCP does not offer `cut_out_subject`. The command is called as `<BOPENCUT_CUTOUT> --in IN.mp4 --matte MATTE.mp4`. It must write a matte video as long as the input (within 0.1 s): white where the subject is, black where the background is, and grey for soft edges such as hair. Its size is scaled to the input's. The setting is one executable path or a command line with quoted parts, as for `BOPENCUT_TTS`. A picture is sent as a second of video, at most 1920 pixels on its long side, and the frame in the middle of the matte is used, so the same command does both.
- **A wrapper:** most matting tools take other arguments, so a few lines adapt them. For example, around Robust Video Matting (adjust it to your install), saved as `cutout.py` and set as `BOPENCUT_CUTOUT="python /path/to/cutout.py"`:
  ```python
  import argparse, subprocess, sys
  parser = argparse.ArgumentParser()
  for name in ("--in", "--matte"): parser.add_argument(name, required=True)
  args = vars(parser.parse_args())
  subprocess.run([sys.executable, "inference.py", "--variant", "mobilenetv3", "--checkpoint", "rvm_mobilenetv3.pth", "--device", "cuda",
                  "--input-source", args["in"], "--output-type", "video", "--output-alpha", args["matte"]],
                 cwd="/path/to/RobustVideoMatting", check=True)
  ```
- **What it reads:** `bun run agent cutout --name NAME --file PATH` reads a video or picture under `AGENT_FILES_ROOT`. `--project-id ID --media NAME` reads a project's stored media (by name or ID). `--start` and `--end` (source seconds) pick a video's range; the default is the whole file, at most 30 minutes per run. A picture takes neither. The server can be closed. ffmpeg cuts the range to an MP4 for the command (an odd width or height is rounded down to an even one) and joins the picture and the matte into a VP9 WebM with transparency.
- **What it writes:** `AGENT_FILES_ROOT/cutouts/NAME.webm`, with no sound, or `NAME.png` for a picture, at the picture's own size; what was transparent in it stays so. The JSON has `cutout`, `source`, `start`, `end`, `duration` (not for a picture), `width`, `height` and `asset`, which goes into a draft `add` element as it is.
- **In the editor:** when the server has `BOPENCUT_CUTOUT`, right-clicking a video clip or a picture offers **Cut out subject**. The server cuts out the range of stored media the clip plays into `cutouts/clip-<hash>.webm`, or the picture into `.png` (the same range again replaces it). The cutout comes into Media and goes on a new track right above the clip, as a copy of it: the same timing, speed, transform, keyframes, effects and mask. The clip stays as it is. One Undo takes the track back; the cutout stays in Media. Editing goes on meanwhile, and the notice can cancel the run. A clip trimmed, moved to other media or deleted meanwhile gets nothing on the timeline.
- **Lining up:** second 0 is `start` of the source. A clip that plays the source from `trimStart` T at timeline second S for D seconds: cut out `--start T --end T+D` and add the cutout at `start: S` on a new track right above the clip, with the clip's transform, speed and keyframes. Then put the text on a track between the two. Matting runs on every frame, so cut out only the range a clip plays.
- **Safety:** an existing name is kept unless you pass `--replace`. A failed, cancelled or timed-out run (default 1800 s, `--timeout SECONDS`) leaves the earlier file unchanged. A matte of another length than the input fails the run, because it would not line up.

## Character cutout

A drawn character (an anime character, a VTuber) comes out of a normal recording with no green screen, no setting and nothing to install. It does not find real people or things by itself: pick them.

- **In the editor:** right-click a video clip or a picture, then **AI**, **Cut out character (VTuber, anime)**. The cutout goes into Media and on a new track right above the clip, as a copy of it, in one Undo step. The notice shows how far it is and can cancel it.
- **For agents:** the MCP tool `cut_out_character`, with the arguments and the answer of `cut_out_subject`. Its `asset` goes into a draft `add` element as it is: over the clip with the clip's transform, before another background, or in a 3D scene. `area: {x, y, width, height}`, in fractions of the picture from its top left, cuts out only what is in that part.
- **Which character:** a VTuber who stands small at the edge of the picture most of the time comes out alone, without the drawn characters of the game behind; a guest beside them comes too. Without one, every character comes out. To choose yourself, put a rectangle mask around the character first (or use the facecam clip of a split layout), or pass `area`.
- **One picked character or thing:** choose **AI**, **Pick what to cut out…** and drag a box around one whole character or thing (a car, a cup, a pet, a person) in the picture at the playhead. Only that one comes out, wherever they go in the clip, also when they walk, stand beside others or leave the picture for a while. Choose a moment when all of the character shows: what is hidden there may be left out later. What is no drawn character is cut along the picture's own colours: a clear edge comes out clean, and hair, fur, glass, or something the colour of what is behind it come out rougher. For agents: `area` is the box and `at` the source second at which it is around the character or thing (0 for a picture).
- **How it works:** a hidden browser (as for exports) looks at 6 to 12 frames to find where the character is, so a small one in a corner is cut out as finely as a large one, then runs the model on every frame, on every second one above 30 frames a second. Where one frame loses the character, or shows a piece of background, and the frames before and after it agree, that frame is put right, so the cutout does not blink. ffmpeg joins the matte with the picture into the VP9 WebM of the subject cutout, `cutouts/<name>.webm`, or a `.png` for a picture.
- **How long it takes:** 6 to 12 seconds for each second of video on a laptop RTX 3060, and minutes on graphics built into the processor. Following a picked character takes about 30 seconds for each second, at most 2 minutes at a time. Cut out only the seconds you use, at most 5 minutes at a time. Runs wait for each other.
- **The model:** ISNet trained on anime characters ([skytnt/anime-seg](https://huggingface.co/skytnt/anime-seg), Apache-2.0). The server downloads its 176 MB the first time, checks the file and keeps it in the data folder as `.models/anime-seg.onnx`. To follow a picked character, [EdgeTAM](https://huggingface.co/facebook/EdgeTAM) (Meta, Apache-2.0, as [browser files](https://huggingface.co/jax-image-tools/edgetam-video-onnx)) looks 15 times a second and remembers the character, and the first model draws the fine edge (of anything else, the colours of the picture do: a guided filter on the followed shape); its 65 MB come the first time too, as `.models/edgetam-*.onnx`. Delete the files to free the space; they come back when they are needed. The video itself never leaves the computer.

## Upscaling

`upscale` makes a low-resolution video, a range of it, or a picture 2 or 4 times as large with a model you install, so an old recording, a meme or a screenshot looks sharper in a 1080p or 4K export.

- **The command:** bopcut ships no upscaling model. Set `BOPENCUT_UPSCALE` to a command you install, for example in `apps/web/.env.local`. Without it, `upscale` says what to set and MCP does not offer `upscale_clip`. The command is called as `<BOPENCUT_UPSCALE> --in IN --out OUT --scale 2|4`, where IN and OUT are `.mp4` files for a video and `.png` files for a picture. It must write the same picture larger, with the same shape (within 1%), and for a video as long as the input (within 0.1 s). The setting is one executable path or a command line with quoted parts, as for `BOPENCUT_TTS`.
- **A wrapper:** around the portable Real-ESRGAN (`realesrgan-ncnn-vulkan`; adjust it to your install and pick a model that takes the scale), saved as `upscale.py` and set as `BOPENCUT_UPSCALE="python /path/to/upscale.py"`. Real-ESRGAN's code and weights are BSD-3-Clause, but part of its training data is licensed for research only: check that it fits your use before you install it. bopcut does not bundle or download it.
  ```python
  import argparse, os, subprocess, tempfile
  parser = argparse.ArgumentParser()
  for name in ("--in", "--out", "--scale"): parser.add_argument(name, required=True)
  args = vars(parser.parse_args())
  tool = ["/path/to/realesrgan-ncnn-vulkan", "-n", "realesr-animevideov3", "-s", args["scale"]]
  if args["in"].endswith(".png"):
      subprocess.run(tool + ["-i", args["in"], "-o", args["out"]], check=True)
  else:
      rate = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=avg_frame_rate", "-of", "csv=p=0", args["in"]],
                            capture_output=True, text=True, check=True).stdout.strip()
      with tempfile.TemporaryDirectory() as folder:
          small, large = os.path.join(folder, "in"), os.path.join(folder, "out")
          os.makedirs(small), os.makedirs(large)
          subprocess.run(["ffmpeg", "-v", "error", "-i", args["in"], os.path.join(small, "%08d.png")], check=True)
          subprocess.run(tool + ["-i", small, "-o", large], check=True)
          subprocess.run(["ffmpeg", "-v", "error", "-framerate", rate, "-i", os.path.join(large, "%08d.png"),
                          "-c:v", "libx264", "-crf", "12", "-pix_fmt", "yuv420p", "-y", args["out"]], check=True)
  ```
- **What it reads:** `bun run agent upscale --name NAME --file PATH --scale 2|4` reads a video or a picture under `AGENT_FILES_ROOT` (the default scale is 2). `--project-id ID --media NAME` reads a project's stored media (by name or ID). For a video, `--start` and `--end` (source seconds) pick a range; the default is the whole file, at most 10 minutes per run. A picture takes neither. The server can be closed. ffmpeg cuts the range to an MP4 with its sound for the command, or turns the picture into a PNG, both with square pixels at the shape they show (an anamorphic capture is widened; an odd width or height of a video is rounded down to an even one). A video that is already 4K is refused, because the result would be scaled back to the same size.
- **What it writes:** `AGENT_FILES_ROOT/upscaled/NAME.mp4` (H.264 with the range's sound) or `NAME.png`. A video larger than 3840x2160 (2160x3840 upright) or a picture larger than 8192 on a side is scaled down to fit, so 4x of a 1080p video gives 4K. The JSON has `upscaled`, `source`, `scale`, `width`, `height`, for a video `start`, `end` and `duration`, and `asset`, which goes into a draft `add` element as it is.
- **In the editor:** when the server has `BOPENCUT_UPSCALE`, right-clicking a video or image clip offers **Upscale** with 2x and 4x. For a video, the server upscales the range of stored media the clip plays, with up to a second on each side so the clip can still be trimmed a little longer, into `upscaled/clip-<hash>-x2.mp4` (the same range and scale again replaces it); a picture goes whole into a `.png`. The file comes into Media and the clip plays it in place of its source, with the same timing, speed, transform, keyframes, effects and masks. Its picture keeps its size on screen, because the file keeps its shape. Other clips of the old file keep it. One Undo brings the original back; the file stays in Media. Editing goes on meanwhile, and the notice can cancel the run. A clip trimmed, moved to other media, locked or deleted meanwhile stays as it is.
- **Lining up:** second 0 is `start` of the source. A clip that plays the source from `trimStart` T plays the upscaled file from T minus `start`. The model runs on every frame, so upscale only the range a clip plays.
- **Safety:** an existing name is kept unless you pass `--replace`. A failed, cancelled or timed-out run (default 3600 s, `--timeout SECONDS`) leaves the earlier file unchanged. A result of another length or shape fails the run, because it would not line up or would change the picture's size on screen.

## Removing a logo or timestamp

`remove-area` takes a rectangle out of a video, a range of it, or a picture: a logo, a timestamp or a channel bug burned into your own recording, or someone who walks through a shot. It uses FFmpeg's own filters, so there is nothing to install. It is meant for footage you own, not for taking other creators' marks off their work.

- **The fills:** `--fill delogo` (the default) fills the area from the pixels around it, which suits a small logo or timestamp on a calm background. `blur` blurs the area, and `pixelate` turns it into squares about a quarter of its smaller side; both are strong enough that a line of text in the area cannot be read. These work on a fixed area, unless it follows what moves.
- **What moves:** `--follow SECONDS` moves the area with what is in it, for a logo that slides, or a face or number plate to blur: pass the source second at which the area lies over it, and it is followed from there both ways through the range (at most 10 minutes), as **Follow a point** does. The cover keeps the size of the thing at its largest plus 3 pixels a side, goes on out of the picture with it, and is off while all of it is out. With `delogo`, it is blurred while part of it is out, because there is nothing to fill from on that side. `lost` in the JSON is how many seconds it was not found (the cover then stays where it was): look at those. An area without edges or corners in it is refused.
- **Someone or something that passes by:** `--fill background` is for a video whose camera stands still. It looks at up to 25 moments of the range (and, for a short range, of up to 12 s before and after it in the same shot) and puts what the same place looks like at most of them in the area, so a person who walks through it is gone. Draw the area around the whole way they take in the range; the rest of the picture is not touched. What is there for more than half of the time stays, and what moves behind them (waves, traffic) stands still in the area. `--preview` only saves that background as `cleaned/NAME.png`, which takes a few seconds: look at it first. `steady` in the JSON is `false` when the picture around the area moves: the camera is not still, so the background does not fit. A picture is refused, because it has no other moments.
- **What it reads:** `bun run agent remove-area --name NAME --file PATH --area X,Y,WIDTH,HEIGHT` reads a video or a picture under `AGENT_FILES_ROOT`. `--project-id ID --media NAME` reads a project's stored media (by name or ID). The area is in pixels of the picture as it shows, as the editor draws it: with square pixels (an anamorphic capture is widened first) and turned the way a phone recorded it (a video shot upright is read upright). It is widened to even pixels and cut to the picture; `delogo` keeps 2 pixels off the edges, because it fills from the pixels around the area. An area with less than 4 pixels a side inside the picture is refused. For a video, `--start` and `--end` (source seconds) pick a range; the default is the whole file, at most 60 minutes per run (a longer file is refused before anything is encoded). A picture takes neither; a GIF is read as a video and comes back as an MP4. The server can be closed.
- **What it writes:** `AGENT_FILES_ROOT/cleaned/NAME.mp4` (H.264 with the range's sound) or `NAME.png`. The JSON has `cleaned`, `source`, `fill`, `area` (the area used, after it was fitted), `width`, `height`, for a video `start`, `end` and `duration`, and `asset`, which goes into a draft `add` element as it is. MCP offers it as `remove_area`.
- **In the editor:** right-clicking a video or picture clip offers **Picture > Remove a logo, text or passer-by…**. The person drags a box over it on the clip's own picture and chooses the fill, and the picture shows about what comes out. For a video, **It moves: follow it** is `--follow` from the frame shown. For a video, **The background behind it** is the fill `background`: the server looks for it each time the box is let go, and the dialog says so when the camera moves. For a video, the server cleans the range of stored media the clip plays, with up to a second on each side, into `cleaned/clip-<hash>-<fill>-<area>.mp4`; a picture goes whole into a `.png`. The file comes into Media and the clip plays it in place of its source, with the same timing, speed, transform, keyframes, effects and masks. One Undo brings the original back. A clip trimmed, moved to other media, locked or deleted meanwhile stays as it is.
- **Lining up:** second 0 is `start` of the source. A clip that plays the source from `trimStart` T plays the cleaned file from T minus `start`. Every frame is encoded again, so clean only the range a clip plays.
- **Safety:** an existing name is kept unless you pass `--replace`. A failed, cancelled or timed-out run (default 3600 s, `--timeout SECONDS`) leaves the earlier file unchanged.

## Playing a clip backwards

`reverse` writes a video's range backwards with FFmpeg, its sound too, so there is nothing to install.

- **What it reads:** `bun run agent reverse --name NAME --file PATH` reads a video under `AGENT_FILES_ROOT`; `--project-id ID --media NAME` reads a project's stored media (by name or ID). `--start` and `--end` (source seconds) pick a range; the default is the whole file, at most 10 minutes per run. `--mute` leaves the sound out. A picture is refused: it looks the same backwards. The server can be closed.
- **Memory:** FFmpeg holds every frame it reverses, so a long range goes in slices of about 200 MB of frames each (from half a second to ten seconds of video), each written backwards and joined last slice first. The sound is small and goes backwards whole.
- **What it writes:** `AGENT_FILES_ROOT/reversed/NAME.mp4` (H.264, AAC). The JSON has `reversed`, `source`, `start`, `end`, `duration`, `sound` and `asset`, which goes into a draft `add` element as it is. MCP offers it as `reverse_clip`.
- **Lining up:** second 0 is `end` of the source. A clip that played the source from `trimStart` T for D seconds plays the reversed file from `trimStart` `end` minus T minus D.
- **In the editor:** right-clicking a video clip offers **Edit > Reverse**, and the clip's **Speed** tab has a **Reverse** button. The server reverses the range of stored media the clip plays, with up to a second on each side, into `reversed/clip-<hash>.mp4`. The file comes into Media and the clip plays it in place of its source, with the same place, length, speed, transform, keyframes and effects. One Undo brings the original and its trim back. To play it without sound, mute the clip.
- **Safety:** an existing name is kept unless you pass `--replace`. A failed, cancelled or timed-out run (default 3600 s, `--timeout SECONDS`) leaves the earlier file unchanged.

## Steadying shaky footage

`stabilize` steadies a video's range filmed by hand with FFmpeg, so there is nothing to install. Where the FFmpeg build has vid.stab, it runs in two passes: the first measures how the camera moves, the second smooths that path and moves each frame back onto it. Otherwise FFmpeg's own `deshake` does it in one pass, less smoothly; the JSON's `method` says which (`vidstab` or `deshake`).

- **What it reads:** `bun run agent stabilize --name NAME --file PATH` reads a video under `AGENT_FILES_ROOT`; `--project-id ID --media NAME` reads a project's stored media (by name or ID). `--start` and `--end` (source seconds) pick a range; the default is the whole file, at most 60 minutes per run. `--strength light|medium|strong` (default `medium`) says how much of the camera's movement is smoothed away. A picture is refused. The server can be closed.
- **The edges:** moving a frame shows its edges. By default the picture is zoomed in just enough to hide them all through the range; `--keep-edges` keeps the whole picture, and the edges that move in are filled from the frame before (vid.stab) or mirrored (deshake).
- **What it writes:** `AGENT_FILES_ROOT/stabilized/NAME.mp4` (H.264, with the range's sound as AAC). The JSON has `stabilized`, `source`, `start`, `end`, `duration`, `strength`, `crop`, `method`, `sound` and `asset`, which goes into a draft `add` element as it is. MCP offers it as `stabilize_clip`.
- **Lining up:** second 0 is `start` of the source. A clip that plays the source from `trimStart` T plays the steadied file from T minus `start`.
- **In the editor:** right-clicking a video clip offers **Picture > Stabilize** with Light, Medium and Strong, and **Zoom in to hide the edges** (kept for next time). The server steadies the range of stored media the clip plays, with up to a second on each side, into `stabilized/clip-<hash>-<strength>[-edges].mp4`. The file comes into Media and the clip plays it in place of its source, with the same place, length, speed, transform, keyframes and effects, so the preview and the export show the same steadied picture. One Undo brings the original back.
- **Safety:** an existing name is kept unless you pass `--replace`. A failed, cancelled or timed-out run (default 3600 s, `--timeout SECONDS`) leaves the earlier file unchanged.

## Camera shake

Visual elements (video, image, text, sticker, graphic and compound clips) take a shake that is added on top of their own transform. Position, zoom and rotation keyframes stay as they are.

- `shake.intensity`: maximum offset in project pixels (0 = off). It is keyframable, so a hit can decay.
- `shake.frequency`: shakes per second, default 8.
- `shake.rotation`: maximum rotation in degrees, reached at the strongest intensity (the base value or the highest keyframe). When intensity is keyframed, rotation scales down with it.
- `shake.seed`: picks the pattern. The same seed always shakes the same way.

Typical settings:
- **Hit:** intensity 30, frequency 12, rotation 2, with intensity keyframes from 30 to 0 over 0.4 s (`keyframes:[{path:"shake.intensity",time:0,value:30},{path:"shake.intensity",time:0.4,value:0}]`).
- **Hand-held:** intensity 3, frequency 1.5, rotation 0.3 over a whole shot.

The settings are in the Transform tab of the properties panel. Preview and export render the shake the same way.

## Motion blur

`params: {"motionBlur": true}` on a video, image, text, sticker, graphic or compound clip blurs its fast movement as a camera does, so a title that flies in leaves a smooth trail instead of jumping from frame to frame. It works in `add`, `set`, `replace`, bundles and compound content; `false` turns it off. It takes no keyframes.

- **What is blurred:** everything that moves the clip itself within a frame: keyframes, in and out animations, shake, its masks and opacity, and a clip it is attached to. Movement inside the footage (a person walking by) stays as it was filmed.
- **How strong:** the project's shutter angle, the same for every clip: 180 (the default) smears over half the way to the next frame, 360 over all of it, 90 over a quarter. A bundle sets it with `shutterAngle` (1 to 360). For an existing project the person picks it under the switch in the Transform tab; drafts do not change it.
- **Where it helps:** movement of about 20 pixels a frame or more, such as fly-ins, whips, fast zooms and spins. On slow movement it is hardly seen, and a clip that stands still is drawn once, as without it (unless keyframes change its mask at that moment).
- **Preview and export:** a paused frame, `get_frames` and the export are drawn the same way. While playing, the preview uses fewer steps, so a very fast clip can show faint bands there. In the export, only thin lines can, on a clip that goes more than about 250 pixels a frame.
- **In 3D:** a clip of a [3D scene](models.md), a 3D model (also where it turns or plays its own animation) and solid 3D text are blurred as they move in space. On the scene's camera clip, `motionBlur` blurs everything in the picture while the camera moves; without it there, only the movement of the clips that have it is. Lights that move or change within a frame are not blurred, and neither are keyframes on the effects and masks of a 3D model. Each step draws the scene again, so a 3D scene with it takes longer to export.

## Split layout (game on top, facecam below)

`{op:"split-layout", match:<a video clip>, facecam:{x,y,width,height}, split?, gameX?}` (or `seen` in place of `facecam`) makes the vertical layout of stream clips from one 16:9 clip (root timeline, vertical canvas such as 1080×1920; a landscape project is refused, because a draft does not change the canvas). `facecam` is the facecam's part of the video's own whole picture, in fractions from its top left. `seen` is its part of the frame that `get_frames` shows of the timeline at `at` (default the clip's start), which is what you look at once the clip is in a tall project: bars, size and place are worked out for you. `split` is the game's share of the height, 0.3 to 0.8 (default 0.6). The clip itself becomes the game: it fills the top window with the whole height of the picture and keeps the sound. The window shows only part of the picture's width (about half at 0.6); `gameX` is where that crop starts, from 0 (the left edge) to 1, and by default it is centred or, when that would show part of the facecam, moved to the side away from it. A silent copy on a new top track, `agentId` `<the clip's agentId>~facecam` (returned as `facecam`), fills the bottom window with the facecam part. Each window is a rectangle mask locked to the canvas (`canvasLocked: true`: centre and size in canvas fractions), so the clip can later move or zoom behind it, for example to follow a face, while the window stays put. Transform keyframes on the clip are replaced; other keyframes and effects stay. The editor has the same as **Split into game and facecam (9:16)…** in a video clip's menu, which also makes a landscape canvas vertical. When a clip of a landscape recording new to the timeline lands in a vertical frame as it is (fit, with bars above and below), from an import or a draft, or the frame turns vertical under one, the editor shows the person a bar below the preview, once per recording in each project: **Fill the frame** (every clip of that recording still as it landed is sized to cover the frame, in one Undo step), **Game + facecam** (this dialog) or **Keep bars**. A clip the draft sizes, moves, masks or locks brings no bar.

## Following a face

**Follow the face…** in a video clip's menu asks for a click on the nose: the editor reads the clip ten times a second, follows the nose through the clip, and writes `transform.positionX/Y` keyframes plus a zoom. A click on a flat part of the picture (no detail to follow) is refused. The keyframes are ordinary and editable; one Undo removes them. Where the nose is not found (a hand in front, a cut), the clip holds still, and the editor says how much of the clip that was.

- **Behind a window** (the facecam of a split layout, which remembers its part of the picture in `reframe.facecam`): the window stays and the picture moves behind it, so the nose stays at the window's centre. The zoom is the least that keeps the nose centred for 95 % of the clip, from 1.15× up to 1.6× (a small facecam or a face that moves far needs more); beyond that, near the facecam's edge, the window stops and the nose moves off centre, so the window never shows the game.
- **Any other video clip** (one subject, such as a talking head): the clip fills the frame (no black bars) and moves so the nose stays at the frame's centre, as far as the picture reaches; near the picture's edge the nose moves off centre instead of showing an empty edge. A landscape clip on a vertical frame is not zoomed in further (it only moves sideways); a clip as wide as the frame zooms in 1.15× to have room to move. To turn a 16:9 talking head into a 9:16 Short, make a 9:16 Mix of it (or set the canvas to 9:16) and follow the face on each of its clips.

An agent does the same with `{op:"face-follow", match:<a video clip>, seen:{x,y}, at?}`. Give `seen: {x, y}`, the nose in the frame that `get_frames` shows of the timeline, in fractions from its top left; or `point`, the nose in the video's own whole picture, as `facecam` is given. `at` is the root-timeline second where that is true (inside the clip; default its start). Before the draft runs, the editor reads the clip's frames and follows the point, as for a click. The op then sets the zoom and replaces the clip's position keys; its result has `follow`: `keys` (how many), `zoom`, `lost` (the share of the clip where the nose was not found) and `fills` (true when the clip fills the frame rather than moving behind a window). It works on a root-timeline video that is on the timeline before the draft. For a split layout, make the layout in one draft and follow the face in the next: the `<agentId>~facecam` copy that `split-layout` makes can be matched by that agent id. For a vertical version of a landscape talking head, make the Mix with `{op:"mix", name, width:1080, height:1920}` in one draft, then send `face-follow` with that Mix's `sceneId`. The pieces that cuts split off the clip (`talk~after`, `talk~after2`, …) on its track follow with it, with one zoom, whether they were cut before or in the same draft: `follow.clips` says how many, `follow.skipped` which ones stayed as they were (locked, or placed by the person). Match a piece by its own agentId to follow only that one, with a point of its own. A point outside the facecam's part, a flat spot, or a clip whose frames cannot be read fails that op alone and says why. It is stale when the person moved, zoomed or keyed the clip since `basedOn`. With live sync on and no tab open, the server follows the point itself, reading the frames with ffmpeg; otherwise the editor does (a tab, or the hidden editor).

## Placing by a point

`place` on a clip puts a point of its picture on a point of another clip, or of the frame, as wide as asked. The editor works out crop, flip, turn, size and fit. It goes in `add` and `replace` (in the element), in `set`, in compound content and in bundles:

```json
{"op":"add", "track":{"name":"Head", "type":"video", "index":0}, "element":{"agent_id":"head", "name":"Head", "asset":{"path":"head.png", "type":"image", "name":"Head"}, "start":0, "duration":4,
 "place":{"on":"photo", "point":{"x":0.68, "y":0.38}, "its":{"x":0.52, "y":0.55}, "width":0.3}}}
{"op":"set", "match":{"agentId":"logo"}, "place":{"point":{"x":0.9, "y":0.08}, "width":120}}
```

- **`point`** is where it goes: in the picture of the clip named in `on` (`agent_id` or id), or in the frame without `on`. **`its`** is the clip's own point that lands there, its middle when left out. Both are fractions of the **whole picture of the file**, from its top left, also when a box crops it; `[x, y]` works too. Read them off with `look_at_media` and `grid` ([Media](media.md)).
- **`width`** is how wide the clip's whole picture gets; its height goes along, and a mirrored clip stays mirrored. Up to 5 it is a share: `0.3` is 0.3 times as wide as the whole picture of `on`, or as the frame. From 10 it is canvas pixels. Left out, the clip keeps its size. For a cut-out with empty space around it, divide by `drawn[2]` of `look_at_media`: a head that fills 0.75 of its file and is to be 0.2 of the photo wide takes `0.2 / 0.75`.
- **It follows.** With `on` the clip is attached to that one ([Attached clips](drafts.md)), so it stays on the point when that is moved, zoomed, turned, flipped or has keyframes. Leave `attachTo` out. Without `on` nothing changes in what it follows; with `attachTo` beside it, it is put in the frame and follows from there.
- **`at`** is the second of the timeline at which it lies there, by default the first at which both clips show.
- **Its own turn stays** (`transform.rotate`): on a photo that is turned it stands as before, and a warning gives the number that turns it along. It must be on a track above the other clip.
- **Its own keyframes stay too**, moved and sized as a whole. One that grows in is measured at its largest. When they move it, or make it grow round another point than `its`, it is off the point at other moments, and a warning says so.
- **In a 3D scene** it is laid flat on the picture of `on`, at the same depth and tilt, so it is on the point from every camera. There `on` is needed, and neither clip can be one that always faces the camera. A 3D model has no picture with points: use `attachTo`.
- **Exact but for one case:** when the other clip is stretched to another shape afterwards (its width changes and its height does not) while this one stands at a slant in it, this one cannot slant with it and its point drifts. Place it again.
- **The answer** has `placed: {on?, at, x, y, width, height, area}`: where the point landed in fractions of the frame, how large the whole picture is in canvas pixels, and the part of the frame it takes, `[x, y, width, height]`, as `area` of `get_frames` takes it.
- It is for a spot that stays where it is in the other picture. A face that moves inside a video: `follow-point`, below.

## Following a point

**A point in a video…** (the last row of **Attach to…**) or the quick tool **Follow a point** keeps a text, sticker, picture, shape or video on something inside a video: a click on it in the preview, and the editor looks for it in every frame both clips are there, both ways from that moment. Then the clip is attached to the video (`attachedTo`, see *Attached clips* in [Drafts](drafts.md#draft-reliability)) and has `transform.positionX/Y` keyframes, as few as stay within a pixel of the point.

- They take the place of the clip's own position keyframes and of a rule for its position, such as a slide-in; scale, opacity and turn stay its own, unless the clip goes along with those too (below).
- **Size** and **Turn**, next to the hint while the point is picked, let the clip also grow (`transform.scaleX/Y` keyframes) and turn (`transform.rotate` keyframes) with the thing there, from how the clip is at the pick; its distance to the point then grows and turns along. Use them for something that should look stuck to the thing: a sign, a screen, the side of a car. They need a spot with detail around it. The clip does not lean with a surface that turns away from the camera.
- The keyframes are written as if the video stood still where it was at the pick. So the video can be moved, turned, zoomed or made to follow a face afterwards, and the clip stays on the point.
- `attachedTo.offset` (`{x, y}`, pixels) is how far the clip stays from the point; the point's own way is the keyframes less that. `attachedTo.size` and `attachedTo.turn`, there only when it goes along with those, are the clip's `scaleX` and `rotate` at the pick: its size and turn now against them is what the thing grew and turned, and the offset is as it was at the pick. Dragging the clip in the preview (and resizing or turning it, when it goes along with that) changes the whole way, and these with it. A number typed in Properties changes one keyframe.
- Where the point is not seen for a quarter of a second or longer, the clip waits: the keyframes there have a step to the next one. The timeline marks the stretch, and Properties lists it. **Pick the point again** there writes new keyframes from where it was lost to the end; the ones before stay. **Stop following** leaves the clip where it is seen.
- Moving the video in time, slipping it or changing its speed afterwards leaves the keyframes behind: pick the point again. Not in a 3D scene.

An agent does the same with `{op:"follow-point", match:<the clip that follows>, video:<a video clip>, point:{x,y}, at?, offset?, size?, turn?, from?}`, both on the root timeline.

- `point` is the thing in the video's own picture, in fractions from its top left; read it off a `get_frames` picture of the source. `at` is the root-timeline second where that is true (default the first moment both clips are there). Point at an edge or a corner with some contrast: a plain spot is refused.
- `offset` (`{x, y}`, canvas pixels, y down) is where the clip's centre goes, counted from the point. Without it the clip stays as far from the point as it is at `at`.
- `size:true` and `turn:true`: it also grows, and turns, with the thing there.
- The clip can be made by the same draft, before this op, with a numeric `start`; the video must be on the timeline before the draft. So a label on a thing is one draft: `[{op:"add", track:{name:"Labels", type:"text"}, element:{agent_id:"label", name:"Label", text:"This one", start:1, duration:3}}, {op:"follow-point", match:{agentId:"label"}, video:{agentId:"street"}, point:{x:0.41, y:0.5}, at:1, offset:{x:0, y:-120}}]`.
- The result has `follow`: `keys` (how many keyframes), `range` (the seconds it was looked for), `lost` (`[[from, to], …]` in root seconds, where the point was not seen and the clip waits), `lostShare`, `travel` (how many canvas pixels the point went), `size` and `turn` when asked for (`[least, most]`, in times the clip's size and degrees of its turn at `at`) and `replaced` (the clip's own keyframes or rule for what it now follows went). To mend a loss, look at a frame after it and send the op again with `from` set to where the loss starts, and `point` and `at` of that frame, without `offset`, `size` and `turn`: the keyframes before `from` stay, and it goes on as it did.
- The editor reads every frame of that stretch (a tab, or the hidden editor; with live sync on and no tab open the server, with ffmpeg), so a long one takes a while: keep the clip as long as it is needed. It is stale when the person changed the clip's place in the picture or what it follows, or moved, trimmed or retimed the video, since `basedOn`.

## Transitions

`{op:"transition", match:<the clip after the cut>, type, duration?, color?, easing?, params?, replace?}` adds a transition into the matched clip from the clip before it on its track (root timeline). The matched clip and its track must be visible. A continuation skips hidden outgoing clips. It is made of ordinary, editable parts (nothing is locked or baked, and the preview and the export render it the same way). `duration` is in seconds (default 0.5, at most 5, rounded to whole frames, at least 2 frames, and never longer than the clip it leads into). `easing` (as for keyframes: `linear` by default, `ease-in-out`, `[x1, y1, x2, y2]`, ...; not `bounce`) shapes each fade, slide or other move of it. In the editor, the person does the same from a clip's right-click menu (*Transition in*: a kind, a length and *Even* or *Smooth*; the picker at a cut also has a stylised kind's settings); choosing another kind or length there replaces the transition, and *None* removes its parts and a slide-in.
- `flash` (white) and `dip` (black, or `color:"#rrggbb"`): a full-canvas shape on the track "Transition flashes" just above the clip's track, centred on the cut, fading in to the cut and out after it (opacity keyframes; at the very start of the timeline it starts at full strength).
- `crossfade`: the end of the clip before continues for `duration` on a track "Transitions" just above the clip's track (a video track, or a text or graphic track for a title or a shape): a copy that starts where the clip before was cut, starting as the clip ended (its animated opacity, position and volume at its last frame), with an opacity keyframe to 0. It wears the clip's effects and masks, and those the clip gets, changes or loses later too, so give a clip its look before or after its transition, never to the part. Of clips ending at the cut, the one drawn on top is continued. The clips themselves do not move. Where the footage after the end of a video runs out, the part holds its last picture until the transition ends and has no sound (the result has `held: true`). A compound clip cannot be held: with less than `duration` left in it, the transition is that long (the result has the `duration` used), and with none it fails (use `flash` or `dip`).
- `slide-left`: the same continuation slides out to the left (position keyframes) while the matched clip slides in from the right (position keyframes on it; refused when it already animates its position). `slide-right`, `slide-up` and `slide-down` do the same the other ways (up and down move `transform.positionY`, by the canvas height).
- `whip`: a `slide-left` whose continuation also blurs as it goes: a Blur effect of its own, after the clip's effects, its intensity keyed from 0 to 60.
- `blur`: the continuation fades out while it blurs (its own Blur effect, intensity from 0 to 50).
- `zoom-in` and `zoom-out`: the continuation fades out while it grows to 1.6× or shrinks to 0.5× its size as it ended (scale keyframes). `spin`: it fades out while it turns 180° and shrinks to 0.4×. The matched clip does not move.
- `wipe`, `circle`, `cross-zoom`, `glitch`, `film-burn` (a light leak), `warp`, `pixelize`, `ripple`, `burn` and `cube` (the editor's *Stylised* kinds): the same continuation, but nothing moves. The preview and the export draw it together with the matched clip through the kind's shader, where the matched clip is drawn (each clip keeps its own crop, position, effects and mask; circles, rings and blocks keep their shape on a vertical frame). `params` sets the kind, as in the table; an unknown key, or a value out of range or not in the list, fails the op, and the error names the valid ones. The result has the `params` used. The part keeps them as `transition.<key>` params and its curve as `transition.curve` (`linear`, or `x1,y1,x2,y2`); it reaches its end on the part's last frame, also after a trim shortens the part. When the matched clip draws nothing at a frame (its footage not loaded yet), the continuation fades out over it as a crossfade does.

| type | params (default) |
|---|---|
| `wipe` | `direction`: `left`, `right`, `up` or `down`, the way the edge travels (`left`); `feather`: softness of the edge, 0 to 100 (20) |
| `circle` | `direction`: `open` (the matched clip grows from the centre) or `close` (`open`); `feather`: 0 to 100 (30) |
| `cross-zoom` | `intensity`: 0 to 100 (40) |
| `glitch` | none |
| `film-burn` | none |
| `warp` | `direction`: `left`, `right`, `up` or `down` (`left`); `feather`: 0 to 100 (10) |
| `pixelize` | `size`: how big the blocks get, 1 to 100 (50) |
| `ripple` | `intensity`: 0 to 100 (50) |
| `burn` | `color`: of the burning edge, `#rrggbb` (`#ff8000`) |
| `cube` | none |

- The continuation kinds (all but `flash` and `dip`) need the clip before, and go on past its end as `crossfade` does. Each move takes `easing`.
- The result has `type`, `duration`, `shortened: true` when the transition is shorter than asked (what a compound clip before has left, or the matched clip's own length), `held: true` when a video before ran out of footage, and the address of the added part (`element`). Its agentId is `<agentId of the clip>~<type>`. A transition is refused if a part with that agentId already exists, unless it replaces it (`replace`, below). A transition at another cut reuses the track just above when it has that name and kind, is visible and free there and, for video, muted (not muted, for a continuation with sound).
- To change the transition a clip has, add `replace: true`: `{op:"transition", match, replace:true, duration:0.3}`. What the op leaves out stays: the kind, the length and the easing, and for the same kind its `params` (those given are merged in) or `color`. On a clip with no transition it adds one, and then needs a `type`. When the new one cannot be made, the old one stays.
- `type: "none"` removes the transition with its parts and a slide-in; the result has `removed`, how many parts there were (0 is no error). A transition with a locked part, or one the person changed since `basedOn`, is neither changed nor removed.
- Sound: a continuation (every kind but `flash` and `dip`) keeps the sound of the clip before when that clip plays its own: a video with its source audio on, not muted, on a track that is not muted, and without a `fadeOut` of its own. It then plays on under the next clip and fades out over the transition (`fadeOut` the part's length, on a "Transitions" track that is not muted). Otherwise the part is silent. The next clip's sound is not changed, and `flash` and `dip` change no sound (use `fadeIn`/`fadeOut` on audio clips).
- The parts belong to the matched clip: each stores its id (`transitionOf` in the snapshot), and edits to that clip, in a draft or in the editor, carry over in the same step (one Undo takes back both). Deleting the clip deletes its parts. A slide that goes in any way, also by itself or with the clip before, takes its slide-in off the clip. Moving it, or trimming its start, moves them by as much, unless the same edit moved the part itself; a part moved before 0 s loses what would be there. A part never runs past the clip's end: a clip trimmed shorter cuts its parts there (pieces split off the clip in the same edit count as the clip, so a split inside a transition leaves it whole), a clip trimmed to the playhead passes its parts to the piece that is left, and a clip a `replace` op swaps passes them to the new clip. Hiding the clip, or its track, hides its parts in the preview and the export. Locked parts stay as they are. A continuation (any kind but `flash` and `dip`) also stores the clip before the cut, whose footage it goes on showing (`transitionFrom` in the snapshot). Deleting that clip, or moving its end off the cut (a trim or speed change that leaves a gap), removes the part. Trimming its end or changing its speed while it still ends at the cut (ripple editing, Premiere's ripple trims) makes the part go on from the clip's new end at its speed, for as long as its footage lasts, then on its last picture for a video (a part of another clip gets shorter and still makes its whole move). A split, a freeze frame or a range cut inside that clip passes the link to the piece at the cut. The part also starts from how the clip now looks on its last frame: a change to the clip's own values or keyframes there (opacity, position, size, turn, volume) carries over, apart from a value the same edit set on the part itself; its animation presets do not. Edits to the clip after the cut alone (moving it, trimming its start) still only move the parts. A flash or dip does not depend on the clip before. Parts from before the links follow by their agentId (`<agentId of the clip>~<type>`), and a crossfade or slide from before `transitionFrom` finds the clip before by its footage (same file, ending at the cut on the clip's track, playing up to where the part starts). Copying, cutting or duplicating a clip takes its parts along, linked to the copies; a continuation only goes when the clip before it is copied too. A part copied by itself is a plain clip and follows nothing.

### Animation presets

`animate:{in?, out?}` on an element (bundles, draft `add`), or the draft op `{op:"animate", match, in?, out?}`, gives a visual clip an in and an out animation. Each side is a preset name or `{type, duration}` (seconds, 0.05 to 10):
- in: `fade` (0.3 s), `pop` (grows past its size and settles, 0.35 s), `impact` (comes down from 1.6x and lands, 0.25 s), `push` (a slow push in: shown from the first frame, grows from 0.92x to full size at an even pace that eases out, 1 s; set it to the clip's length for a zoom through the clip, its last tenth at full size; meant for text and other clips smaller than the frame, as a video that fills the frame shows what is behind its edges early on), `blur` (from blurred, 0.4 s), `typewriter` (text only: the letters appear in reading order, 1 s), `letters` (text only: the letters rise and fade into place one after another, 1 s), `words` (text only: the same a word at a time, 0.8 s), `letters-pop` and `words-pop` (text only: each letter or word grows from small, past its size, and settles in its place, fading in, 1 s and 0.8 s), `letters-blur` and `words-blur` (text only: each letter or word comes into focus in its place, fading in, 1 s and 0.8 s), `scramble` (text only: random letters in the letters' places settle into the text in reading order, changing 20 times a second, 1 s), `write-on` (text only: each letter's outline is drawn by a pen line, then the letter fills in, one letter after another, 2 s).
- out: `fade` (0.3 s), `fall` (drops a quarter of the canvas and tips over 8°, 0.5 s), `dissolve` (blurs, grows a little and fades, 0.5 s), `typewriter` (text only: the letters are deleted from the end, like a backspace held down, 0.6 s), `letters` (text only: the letters sink and fade away one after another, first letter first, 0.8 s), `words` (text only: the same a word at a time, 0.6 s), `letters-pop`, `letters-blur`, `words-pop` and `words-blur` (text only: first letter or word first, each swells a little and shrinks away, or blurs, as it fades, 0.8 s for letters and 0.6 s for words), `scramble` (text only: first letter first, each letter turns into random letters and fades, 0.8 s), `write-on` (text only: first letter first, each letter's fill fades to its outline and the pen line takes the outline back, 1.5 s).
- `none` removes that side's preset.

A preset is a setting of the clip (the params `animation.in`, `animation.inDuration`, `animation.out`, `animation.outDuration`; `"none"` for no preset; also in the editor's Animation tab), drawn on top of the clip's own opacity, transform and effects; the clip's keyframes are never changed. Raw `params` with these keys (`set`, elements) are checked like `animate`. An in preset runs from the clip's start and an out preset up to its end, so trims and speed changes keep them in place; when both would not fit, both are shortened alike and leave the clip whole for a moment (so an in preset completes on a drawn frame). A split keeps the in preset on the left part and the out preset on the right part (like audio fades); ungrouping a trimmed compound clip drops the preset of a side that was cut off; copies keep both. A transition's continuation starts as the clip looked at the cut (presets included: text going out a letter or word at a time stays hidden in it, and a typewriter going out carries its typed share over as the `typewriter` param) and has no presets of its own. The selection box in the preview shows the clip's own position, not the preset's motion.
- `typewriter` is for text: the letters appear in reading order (right-to-left text from its right edge), and as an out preset they go the other way; a line mixing both directions appears whole once typed (and goes at once as the out preset starts); underlines are drawn only while the text is whole, and a box around the whole text (the `block` background shape) stays from the first frame to the last; caption words a trim cut off take none of its time. The text param `typewriter` (0 to 1, keyframable) does the same by hand. The text param `typewriterCaret` (true or false, default false; Typing cursor in the Animation tab, shown when a side has the typewriter preset or the `typewriter` param has keyframes or is below 1) adds a typing cursor while the text is typed or deleted: a bar as tall as the letters, outlined and filled like them, just after the last letter typed (left of it in right-to-left text; it grows and fades with a caption word that does, and is hidden with a word not yet revealed), at the start of the text before the first letter; it goes once the text is whole. A transition's continuation has none, as nothing is typed in it.
- `letters`, `words` (with their `-pop` and `-blur` kinds), `scramble` and `write-on` are for text, in and out: each letter or word stays where it is in the finished text, a line with right-to-left letters comes in (or goes) as one piece (it is not scrambled), a box around the whole text (the `block` background shape, the default) is there from the first frame to the last, a per-line box grows as its letters come in (and shrinks as they go), a per-word box comes in with its word's first letter and goes with its last, and underlines are drawn only while the text is whole. A written letter (`write-on`) does not rise: its pen line has the letter's colour and fades as the fill comes in, the text's own outlines come with the fill, and the shadow follows what is drawn (the pen line's too). Caption words a trim cut off take none of the preset's time. Scramble's random letters are taken from the text's own letters and fitted into each letter's place; a frame shows the same letters in the preview and in an export. While the `typewriter` param is below 1, the typewriter decides what is shown and these presets wait.
- The op's result has `animate:{in, out}` (each `{type, duration}` or null). With `basedOn`, the op is stale when the user changed a side it sets since the snapshot.

## Freeze frames

`{op:"freeze", match:<a video clip>, at, duration?}` holds the clip's frame at `at` (root timeline seconds, put on the nearest frame, inside the clip) for `duration` seconds (default 2, at most 60, whole frames), like **Freeze frame** in the menu under the arrow beside the timeline toolbar's Split. The clip is split at `at`, a still of that frame (read from the clip's own media, after its trims and speed, and saved as image media named `<clip> freeze <seconds>s.png`) holds there, and the rest of the clip plays after it. The still keeps the clip's look at that moment (transform, opacity, effects and masks, with keyframed values fixed there) but has no sound and no in or out animation.
- What starts at or after `at` on the clip's track moves right by `duration`. With ripple editing on for every track in the editor, all of them do; otherwise other tracks (a voice, music, titles) stay, so plan a matching gap or `cut` if they must stay in sync. Captions of the clip itself, and what is attached to it, follow its two parts.
- The still's agentId is `<agentId>~freeze` and the part after it `<agentId>~after`, numbered (`~freeze2`, `~after2`, …) when taken already (at the clip's first frame there is no part before, and the clip itself plays after the still).
- The frame is read before the timeline changes, like an asset: if it cannot be read, nothing in the draft is applied. If the clip changed meanwhile so that `at` no longer shows that frame, the op fails (resend).
- A locked clip is refused (`locked:`); with `basedOn`, a clip the user changed since the snapshot is left alone.
- The result has `at`, `duration`, `sourceTime` (the moment of the file frozen), `element` (the still) and `after`.

## Cover pictures

`{op:"cover", at, lines?, frame?, name?, subject?}` makes a cover (a thumbnail) as a new scene, like **Make a cover** in the preview's right-click menu: the clean frame of the video or picture that shows at `at` (root timeline seconds, without the captions and text over it), its subject cut out large with an outline over a blurred and darker picture, and one or two `lines` of big text. `frame` is `"same"` (the timeline's own, default) or `"16:9"` (1920×1080). `name` is the scene's (default `Cover`, numbered when taken). It works on the timeline as it was before the draft.
- The subject needs the server's cutout command (see *Subject cutout*); without it, or when nobody is found in the frame, the cover keeps the whole frame and `noSubject` says why. `subject:false` asks for the whole frame. Cutting out can take longer than a usual draft: wait for the rev with `get_draft_result` (or in `draft-result.json`).
- The result has `sceneId`, `name`, `canvas`, `sourceTime` and `clips:{picture, subject, lines:[…]}`, the ids of its ordinary clips. Change them with `set` in a draft with that `sceneId`.
- **Check and save it:** look at it with `get_frames` (`times:[0]`, that `sceneId`), also at `width:160`, the size it is seen at. Then save it with `format:"png"` (CLI `frames --scene-id ID --times 0 --png`): the path in the answer is the cover at full size.
- Pick a frame with a clear face and expression and nothing moving fast; keep the lines to two to four words each.

## Splitting into shots

`{op:"split-shots", match:<a video clip>, sensitivity?, shortest?, skip?}` splits a root-timeline video clip where its picture changes to another shot, one clip per shot, like **Split into shots…** in a video clip's menu. Before the draft runs, the editor reads the clip's frames (small and grey, after its trims and speed), or the server does with ffmpeg when it applies the draft itself; the op then splits at what was found.
- A frame is a cut when it changes enough and by several times as much as the frames around it, so pans and fast motion are not cuts; a flash that goes back to the same picture within a quarter second is not one either. Fades and dissolves are not found.
- `sensitivity` is 0 to 100 (default 50): higher finds fainter cuts. `shortest` is the shortest shot in seconds, 0.1 to 10 (default 0.5): of two cuts closer than that the bigger change stays, and no cut is made that close to either end of the clip. `skip` is a list of root-timeline seconds: a cut within a frame of one is not made. To check the cuts first, look at frames around them with `get_frames`, then send the op with `skip` for the wrong ones.
- The parts keep the clip's name, end to end; the first keeps the clip's id and agentId, the later ones get `<agentId>~shot2`, `~shot3`, … (numbered further when taken). The first part keeps the fade in and the last the fade out. Captions and transitions linked to the clip follow the parts. Nothing else moves.
- It works on a video clip that is on the timeline before the draft, not one an earlier op of the same draft moved, trimmed or sped up (the op fails: split it in a draft of its own). A locked clip is refused; with `basedOn`, a clip the user changed since the snapshot is left alone. Settings out of range, or frames that cannot be read, fail the op alone and say why.
- The result has `found` (cuts found before `skip`), `cuts` (the root-timeline seconds it split at) and `parts` (each part's address, in order). With no cut found, the clip stays whole and `parts` is the clip.

## Fine trims: roll, slip and slide

Three ops fine-tune a cut without changing how long the timeline is: nothing after the clips moves, also with ripple editing on.

- **`roll`** moves the cut between two clips that touch: one gets longer as the other gets shorter. `match` is the clip after the cut; `edge:"end"` means the cut at the matched clip's end instead.
- **`slip`** shows another part of the recording in a clip that keeps its place and length.
- **`slide`** moves a clip between the two that touch it: the one before ends later or earlier, and the one after starts with it.

```json
{"op":"roll", "match":{"agentId":"scene-5"}, "by":-0.2}
{"op":"slip", "match":{"agentId":"scene-5"}, "toWord":"jadi"}
{"op":"slide", "match":{"agentId":"b-roll-2"}, "toWord":{"text":"lihat", "occurrence":2}, "of":{"agentId":"voice"}}
```

- **How far:** give exactly one of these.
  - `by` is in seconds, rounded to whole frames; less than 0 is earlier. A slip counts seconds of the recording: `by:1` starts the clip 1 s later in it, at any speed.
  - `toWord` puts the cut (or the slipped or slid clip's start) where that word starts, `afterWord` the cut or the clip's end where it ends, on a frame that leaves the word whole. A word is named as for `startAtWord` ([Audio](audio.md#cuts-that-never-chop-a-word)). Without `occurrence` it is the nearest one within reach; with it, the count is over those within reach, in the order they are said.
- **Whose words:** a roll takes the clip after the cut for `toWord` and the one before it for `afterWord`; a slip takes its own. `of` names another clip on the same timeline instead, such as a voice-over (a locked one too). Such a clip counts only for the words it plays. A slide always needs `of`, because its own words move with it.
- **What follows:** the video's separated sound, when it is in sync (`sound:false` leaves it, so the sound changes before or after the picture); captions and transitions linked to the clips; and keyframes, which stay on their footage. A `roll` of a sound clip moves only the sound.
- **Where it stops:** at the end of a recording, at a clip one frame long, at another clip on the track, and where a transition needs the footage. The op then goes as far as it can, and its result says so: `limit` (why) and `room:{earlier, later}` (the seconds it could go each way). Already at the end, it fails.
- **Refusals:** a locked clip (`locked:`), a roll without two clips that touch, a slide without a clip touching on both sides, a slip of a picture or other clip without a recording, and, with `basedOn`, a clip whose timing the person changed since (or whose keyframes, when the edit moves them with the footage). Under `keep`, the op is refused only when it would change timing the person set: `kept` lists the fields, and `take` gives them back to the agent.
- **The result** has `by` (seconds moved on the timeline), `frames`, `elements` (every clip changed) and, for a word, `word`.

## Text that fits

A plain text (a title, a name, a label) is as wide as it is typed, so a long one runs out of the frame. Give it a maximum width, and a longer text typed later wraps and gets smaller to stay inside it:

- **`fit.width`:** the most it may take, in canvas pixels before the clip's scale, with its box's padding. `0` (the default) is off.
- **`fit.lines`:** the most lines, 1 to 8. `0` (the default) is any number.
- **`fit.grow`:** where more lines go. `both` (the default) keeps the middle where it is, `up` keeps the bottom edge of its box, `down` the top edge.

It wraps between words first. Only when it would need more lines than `fit.lines`, or when one word is too wide, it gets smaller, down to half its `fontSize`. Text that is still too long then runs past the width: nothing is cut off. Lines made with `\n` stay. A run of text without spaces, such as a Chinese or Japanese sentence, counts as one word: put the line breaks in with `\n`.

```json
{"op":"add","track":{"name":"Titles","type":"text"},"element":{"agent_id":"title","name":"Title","text":"How a small team built a video editor in one year","start":0,"duration":4,
  "params":{"fontSize":8,"textAlign":"left","transform.positionX":-420,"transform.positionY":300,"fit.width":840,"fit.lines":2,"fit.grow":"up",
    "background.enabled":true,"background.color":"#101828"}}}
```

- The lines and the size are worked out when it is drawn. The stored text and `fontSize` stay as given, so look at a frame to see them.
- These do not take keyframes. Text in 3D follows them too. A caption has `caption.maxWidth` instead (see [Captions](captions.md#native-styled-captions)).

## Quote cards (native, editable)

A quote card is a rounded box with a frame, a small source label, and two or three bold lines in different colors. Build it from native text so the person can edit it. Never draw it as a PNG.

- **The card:** one text element.
  - Make it a `caption`, so words can take a second color (word times must not overlap, but without `caption.reveal` or active highlighting they change nothing on screen): words with `highlight:true` take `caption.highlightColor`, and the rest take `color`. `caption.highlightScale` (1 to 3) also makes them bigger, with room in their line: a number that should jump out.
  - Line width: `caption.maxWidth`.
  - Bold: `fontWeight:"bold"`.
  - All caps without retyping: `textCase:"upper"` (or `"lower"`; `"none"` shows the text as typed). The typed text is kept, and word times and highlights still match.
- **The box:** set these params on the same element.
  - `background.enabled:true`, `background.color` (the fill, or `transparent` for a frame only);
  - `background.cornerRadius` (0 to 100, % of the shorter side);
  - `background.paddingX` and `background.paddingY`;
  - `background.borderColor` and `background.borderWidth` (canvas pixels, drawn inside the box's edge; 0 for none).
- **How it fits:** the box sizes itself around the text, so it grows and shrinks when the person edits the words.
- **The label:** a second, small text element just above the box's top edge, in the same `group` as the card, so they move together.
- **A third color:** put that line in its own text element under the first, without a box, inside the same group.

```json
{"op":"add","track":{"name":"Cards","type":"text"},"element":{"agent_id":"quote-1","name":"Quote","group":"quote-1","start":12,"duration":4,
  "caption":{"text":"Harga naik 30% dalam setahun","words":[{"text":"Harga","start":0,"end":0.8},{"text":"naik","start":0.8,"end":1.6},{"text":"30%","start":1.6,"end":2.4,"highlight":true},{"text":"dalam","start":2.4,"end":3.2},{"text":"setahun","start":3.2,"end":4}]},
  "params":{"fontSize":7,"fontWeight":"bold","color":"#ffffff","caption.highlightColor":"#ffd400","caption.maxWidth":800,
    "background.enabled":true,"background.color":"#101828","background.cornerRadius":12,"background.paddingX":48,"background.paddingY":40,
    "background.borderColor":"#ffd400","background.borderWidth":6}}}
```

## A picture in a box

An image clip has the shape of its picture. With `params: {"box.shape": 1, "box.fit": "cover"}` it has a shape of its own, whatever picture it shows: `box.shape` is the width over the height (`1` a square, `0.8` a 4:5 portrait, `0` the picture's own again). `box.fit` is `cover` to fill the box, with what sticks out cut off evenly, or `contain` (the default) for the whole picture inside it with nothing around it, as for a logo. At a scale of 1 the box is as large as fits in the frame, and masks, effects and `get_frames` bounds go by the box. A 3D model and a Lottie have none.

```json
{"op":"set","match":{"agentId":"portrait"},"params":{"box.shape":1,"box.fit":"cover"}}
```

## Lottie animations

Lottie JSON (exported from After Effects with Bodymovin, or from LottieFiles) and dotLottie (`.lottie`) files import like pictures, from the Media panel, a drop or a draft asset with `type:"image"`. A clip of one is a picture clip: position, scale, rotation, opacity, keyframes, effects, masks and trims work as on any image.

- **Length:** a new clip is as long as the animation. Make it longer and the animation plays again from its start; a split clip's later part goes on where the first part stopped.
- **Drawing:** every frame is drawn from the file for the time shown, at the size it is shown (larger where the clip is scaled up, up to 4096 pixels on the longest side), so the shapes stay sharp and preview and export show the same frame. A 30 fps animation is drawn between its frames on a 60 fps timeline. Transparency is kept.
- **The player:** dotLottie's player (MIT, ThorVG in WebAssembly) loads with the first Lottie a project draws. The editor serves its WebAssembly itself (`/api/lottie/player.wasm`), so nothing is fetched from the internet. Expressions in a file run inside that module, not as page scripts. A dotLottie with several animations plays its first one. Sound inside a dotLottie is not played.
- **Refused at import, with the reason:** a `.json` file that is not a Lottie animation (`This file is not a Lottie animation`), a file the player cannot read (`The Lottie animation could not be read`), and a file over 64 MB (`The Lottie animation is larger than 64 MB`).

```json
{"op":"add","track":{"name":"Overlays","type":"video"},"element":{"agent_id":"confetti","name":"Confetti","asset":{"path":"lottie/confetti.lottie","type":"image","name":"Confetti"},"start":3,"duration":2}}
```
