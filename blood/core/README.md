# core

The module that a page or a server loads: one session with the project of a writer, or with the log of a project. `exports.blood` has the functions, `session.blood` what a call does, and `features.blood` which package a message goes to. `check/features.mjs` writes that last file. `web/host` is the host around the module.

## How long a message takes

On a project of 3,000 clips: 1,000 pieces of a recording on the main track, 900 captions that go with them, 300 pictures with keyframes and 775 sounds. The time is that of the whole call: read the message, work out the change, make the step and write it. It is the best of five, on a build server of GitHub.

Of the 163 messages that were timed, half take less than 1.7 ms in the module, and 152 less than 7 ms. These take longer than a frame of 16 ms:

| Message | wasm, ms | native, ms | Why |
|---|---|---|---|
| `looks.transition` with `"all":true` | 202 | 98 | Puts a transition into each of a thousand cuts, each after the one before it: a step of 740 KB. One transition takes 2 ms |
| `review.away`, `review.compare` | 70 | 155 | Reads a second project of 3,000 clips, 1.8 MB, and compares the two. Asked once, when somebody comes back or opens a version |
| `sound.snap` | 69 | 121 | Too slow. It looks for the beats of each sound among all clips |
| `agent.cut`, `text.fillers` | 36 | 20 | Moves the 2,900 clips after the cut: a step of 440 KB. Up to half of the time is a search in `whole_step` that can go |
| `place.order` of a clip of the main track | 31 | 16 | The clip leaves the main track, and 1,900 clips close up. A clip of another track takes 2 ms. The same search can go |
| `review.restore` | 27 | 70 | Reads an earlier version of the project |
| `sound.recording` | 25 | 11 | Changes each clip that plays the recording |
| `agent.speed` | 23 | 11 | What comes after the clip moves. The same search can go |
| `scenes.new` from a scene | 20 | 10 | Copies the scene: a step of 810 KB |

The native build is slower than the module where a message reads a lot of text.

The job `messages` of `.github/workflows/blood-random.yml` measures it again on each push and prints the whole table. On another computer:

```sh
CORE_WASM=core.wasm node check/speed/run.mjs speed.json calls   # the module, and the calls for the native build
blood build core.wasm.root --cdylib --release -o libcore.so
clang -O2 -o replay check/speed/replay.c -ldl && ./replay ./libcore.so calls > native.txt
node check/speed/table.mjs speed.json native.txt
```
