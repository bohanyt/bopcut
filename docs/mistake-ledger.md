# Mistake ledger

This ledger records editing mistakes that bopcut's tools now catch or prevent. Each entry names the test that keeps the fix in place. These checks are free and deterministic: they run in `bun test` on every pull request, with no model and no real project. A change to a tool that brings a mistake back makes its test fail. A change to a prompt, a tool description or the model is compared with the [scorecard](#scorecard) instead, on real recordings.

When you fix an editing mistake an agent made, or one the tools let through, add an entry in the same pull request:

- **Mistake:** what went wrong in the edit, in general terms. Leave out the project, the channel and the people.
- **Fixed in:** the issue or pull request.
- **Check:** the test file from the repository root, then ` › ` and the test's exact name. Write a new test with a small fixture when no test covers the mistake yet.

New entries take the next ID. `apps/web/src/agent/mistake-ledger.test.ts` fails when an ID repeats or is out of order, when a checked file is missing, or when it no longer has a test of that name. Remove an entry only together with the behaviour it guards, and say why in the pull request.

| ID | Mistake | Fixed in | Check |
| --- | --- | --- | --- |
| L001 | A cut landed inside a spoken word and clipped its start or end. | #194 | `apps/web/src/timeline/__tests__/word-cuts.test.ts` › a draft warns about a long overlapping word and moves the cut outside it on request |
| L002 | Dead-air cuts ran through the speech of a clip that had no stored words. | #442 | `apps/web/src/agent/silence-plan.test.ts` › a clip with sound but no stored words blocks cuts over its time unless its media is ignored |
| L003 | A filler sound right against a word stayed in, a pad's width of it left before the word. | #450 | `apps/web/src/agent/silence-plan.test.ts` › a filler right against a word is cut up to that word, not stopped a pad short inside the filler |
| L004 | Speech-to-text word times ran over the pauses beside them, so cuts landed early or late. | #795 | `apps/web/src/transcription/hosted-words.test.ts` › a word ends where the pause after it starts, and starts where the pause before it ends |
| L005 | A word said twice in a row (a restart) stayed in the narration. | #856 | `apps/web/src/agent/clean-takes.test.ts` › a word said twice in a row is cut to its last reading, in two spans; the script's own repeat stays |
| L006 | A kept word the recogniser had not heard was cut off at a splice. | #873 | `apps/web/src/agent/clean-takes.test.ts` › a kept word not heard is clipped by the cut only when the audio around the piece has it |
| L007 | A word the recogniser missed sat inside a planned dead-air cut and was cut away. | #1176 | `apps/web/src/agent/silence-plan.test.ts` › a word the recogniser missed splits the cut around it; it is listed under onVoice |
| L008 | One to three frames of black or of the wrong clip flashed between two clips. | #1238 | `apps/web/src/agent/draft-check.test.ts` › a 1–3 frame gap or overhang is a flash; an invisible gap and a short overlap are not |
| L009 | Stray frames of the neighbouring scene showed at the start or end of a B-roll clip. | #1238 | `apps/web/src/agent/draft-check-pictures.test.ts` › finds the stray frames of the neighbouring scenes at both edges of a decoded B-roll clip |
| L010 | A one-frame gap between clips stayed open because no fix was written for it. | #1238 | `apps/web/src/agent/close-gaps.test.ts` › a gap closes by running the clip before it on, or else by starting the clip after it earlier |
| L011 | Pauses, words and music were read from the game track of a multi-track recording instead of the voice. | #1241 | `apps/web/src/media/audio-track.test.ts` › pauses, loudness scans, speech and music read only the chosen track of a recording |
| L012 | Screen-recording text on a vertical canvas was too small to read, ran off the frame, or sat under a webcam inset. | #1239 | `apps/web/src/agent/draft-check-pictures.test.ts` › a screen recording placed on a vertical canvas: small, covered and clipped text, and a blank screen |
| L013 | A zoom kept gliding across a switch to another screen. | #1239 | `apps/web/src/agent/draft-check-pictures.test.ts` › a pan that glides across a switch to another screen is found; one that ends before it is not |
| L014 | A clip dropped, moved, picked or drafted onto a locked track landed there and was stuck under the lock. | #1422 | `apps/web/src/agent/locked-track.test.ts` › an agent's clip never lands on a locked track reached by alias or by a replace |
| L015 | A draft put a text far too big or outside the frame, and the agent was told nothing. | #1981 | `apps/web/src/agent/after-draft-checks.test.ts` › a text set far too big, and one put at Y 5000, each come back with one line that names the fix; a good draft with none |
| L016 | A part taken from an upright video came at under half its size, so it was blurry in a vertical edit. | #2068 | `apps/web/src/retrieval/retrieval.test.ts` › video: the size is the shorter side's (an upright video keeps its own), then the encoding, cut and browser cookies |
| L017 | A caption above the middle of a tall frame was told it was under a phone app's buttons, and the advice (nearer the centre) made it worse. | #4 | `apps/web/src/agent/after-draft-checks.test.ts` › a wide caption in a tall frame is under the app's buttons in the middle, not above them, and the fix says what helps (L017) |
| L018 | A 3D scene was lit with lamps, but its characters looked flat: their file said they take no light, and nothing told the agent. | #2126 | `apps/web/src/agent/model-parts.test.ts` › a model whose file says it takes no light is told of once, when its 3D scene has lights |
| L019 | An animation kept its dead air when the words of the voice were not known: pauses were asked to be cut, nothing was, and nobody was told. | #2132 | `apps/web/src/agent/acting/script.test.ts` › when nobody knows the words, silence is cut, and what was timed in the recording moves along |
| L020 | A short made in an empty Mix had no sound, and its words could not be captioned: the clip was added with its sound on, but its new track was muted. | #2137 | `apps/web/src/agent/source-audio.test.ts` › a clip added with its sound on is heard, also on a new track (L020) |
| L021 | The end of a vertical short had bars above and below: after the pauses were cut, the face was followed on the first piece only, and no check saw it. | #2138 | `apps/web/src/reframe/__tests__/face-follow-op.test.ts` › the pieces cut off a clip follow the face with it, cut before the draft or in it (L021) |
| L022 | One frame of the shot below flashed at a cut shared by two tracks: the seconds of one clip were rounded up, a hair past the frame. | #2145 | `apps/web/src/agent/touching.test.ts` › rounded seconds stand for a frame: a clip that follows a shot on another track starts and ends with it, without a flash (L022) |
| L023 | A clip could not be split into the game and the facecam in the draft that added it: the size of its picture was looked up in the project only. | #2145 | `apps/web/src/reframe/__tests__/split-layout-op.test.ts` › a clip added in the same draft can be split: its size comes with its file (L023) |
| L024 | Captions grew and moved with a zoom on the face: the zoom was put above every track, with `index: 0`. | #2148 | `apps/web/src/agent/when.test.ts` › a clip starts as its words are said and lasts as long as they do, and a zoom leaves the captions their size (L024) |
| L025 | Cuts and sounds were placed at times of the long video, not of the short: `sceneId` was left out without a word by the tools that read. | #2149 | `apps/web/src/agent/mcp.test.ts` › get_status of a Mix lists that Mix, not the timeline that is open, and an argument no tool has is told (L025) |
| L026 | No pictures of the things that are named, because an icon needed its exact library name: "cat" was refused. | #2151 | `apps/web/src/agent/icons.test.ts` › a thing becomes its colour emoji, at a sticker's size (L026) |
| L027 | Captions missing from the video: the last word ended a rounding error after its caption, the caption was refused, and the answer only said the draft was applied. | #2154 | `apps/web/src/text/caption.test.ts` › small misfits of real speech times are put right, and what is refused is named (L027) |
| L028 | A followed face sat beside the middle of a vertical video: the point given was right, but on a plainly drawn face it moved over to an eye within a second. | #2155 | `apps/web/src/reframe/__tests__/point-track.test.ts` › the nose of a plain drawn face stays the nose: it does not wander off to an eye (L028) |
| L029 | A small picture that should pop in smoothly grew until it covered the face: its size keyframes went to 1, the size of the whole file, not to the clip's own. | #2158 | `apps/web/src/agent/scale-keys.test.ts` › a small picture whose size keyframes blow it up is said so, with the path that keeps its size (L029) |
| L030 | A wide video was put into a tall short as it is, small in the middle with two thirds of the frame empty, and no check said so. | #2159 | `apps/web/src/agent/after-draft-checks.test.ts` › a wide video put into a tall frame as it is, most of it empty, is told of with the ops that fill it (L030) |
| L031 | The hook of a short was a thin line in the plain default font, because only its words, size and color were given. | #2160 | `apps/web/src/agent/plain-text.test.ts` › a title added with only words, a size and a color is told of once, with the op that gives it a design (L031) |
| L032 | It took five tries to put a face in the middle: the nose was read off the tall frame, while the op wanted its place in the whole video. | #2161 | `apps/web/src/reframe/__tests__/face-follow-op.test.ts` › the nose is given where it is seen in the frame, also of a clip that was made larger and moved, and is the same point of the video (L032) |
| L033 | A short of somebody talking was handed over without captions, and no check said so. | #2163 | `apps/web/src/agent/after-draft-checks.test.ts` › a tall video in which somebody talks without captions is told of until it has them (L033) |
| L034 | An icon was put in at size 1, which is as wide as the frame: a cat larger than the person, over the captions. | #2164 | `apps/web/src/agent/after-draft-checks.test.ts` › an icon as large as the frame is told of with the size that suits one, a small one is not (L034) |
| L035 | Somebody peeked over a shoulder while the camera showed only the other person, and nothing said that nobody saw it. | #2176 | `apps/web/src/agent/acting/together.test.ts` › something done outside the picture is told with the shot that shows it, and a planned shot shows it (L035) |
| L036 | A `set` with keyframes that show or hide a part was refused, though an `add` took them. | #2177 | `apps/web/src/agent/acting/act.test.ts` › a set shows and hides a part with keyframes, as an add does (L036) |
| L037 | With `act`, a phone was in the hand of whoever takes it later from the first moment on, and never in the hand that offers it. | #2180 | `apps/web/src/agent/acting/act.test.ts` › characters of a scene act where they stand, as large as they are, and nothing else of it changes (L037) |
| L038 | A finger touched the air beside the button of a machine, and a card went in beside its slot: a file whose one node is not at its zero was drawn elsewhere once it was turned or made larger. | #2183 | `apps/web/src/agent/acting/things.test.ts` › a file with its one node off its zero, turned and too large, stands and is held where it should be, as the editor draws it (L038) |
| L039 | An animation without a voice was refused because its last action had no time left, though it was bopcut that chose where it ends. | #2184 | `apps/web/src/agent/acting/script.test.ts` › without a voice there is time for what is done last (L039) |
| L040 | The thumb went through a card, a book and money, and a cake lay deep in the palm: a hand was closed by its bones, though a thumb ends well past its last one. | #2185 | `apps/web/src/agent/acting/holds.test.ts` › thumb and fingers lie on what they hold, neither beside it nor in it, from hand to hand (L040) |
| L041 | A pupil that looked to the side went behind the white of the eye, which is round, so the eye was empty for a moment. | #2186 | `apps/web/src/agent/acting/holds.test.ts` › pupils that glance stay before the white of a round eye, and one that is moved flat to the side is told about (L041) |
| L042 | Small glances were never seen: the place of a part was kept in steps of 0.01, and a pupil goes 0.003. | #2186 | `apps/web/src/model3d/parts.test.ts` › a part keeps a small move and a part of a degree (L042) |
| L043 | A sword and a microphone hung before the hand that held them: fingers were bent by how thick the whole thing is, up to its guard or head, and not until they touched it. | #2187 | `apps/web/src/model3d/closing.test.ts` › fingers bend until they are around a stick, neither in it nor beside it, whatever is wider above (L043) |
| L044 | The thumb of a fist stuck out to the camera: it turned by the same angles on every hand, wherever its bones lie. | #2187 | `apps/web/src/model3d/closing.test.ts` › the thumb of a fist lies over the fingers, on their outside (L044) |
| L045 | A bag floated beside the fist that carried it: it hung from the middle of the hand and not from its bent fingers. | #2188 | `apps/web/src/model3d/closing.test.ts` › what hangs from a hand hangs in its fingers, not beside them (L045) |
| L046 | A fist opened like a fan, its little finger off by itself and its thumb hooked in the air: every finger bent about one axis, so it kept the slant it has in an open hand. | #2189 | `apps/web/src/model3d/closing.test.ts` › the fingers of a fist lie against each other, on a hand whose fingers stand apart (L046) |
| L047 | A card went into a slot with the wrist bent as far as it goes: it stood out of the side of the palm, so the hand had to be upright. | #2190 | `apps/web/src/model3d/closing.test.ts` › a card that goes into a slot lies in line with the fingers, between the index and the thumb (L047) |
| L048 | Fingers lay over half of the card somebody showed: it was held by the middle of its side. | #2190 | `apps/web/src/model3d/pinch.test.ts` › thumb and finger meet on both sides of something thin, which goes on past the palm's side (L048) |
| L049 | A fingertip went 2 cm into what it held: the many points of its nail pulled the way it points to the back of the hand. | #2190 | `apps/web/src/model3d/closing.test.ts` › a finger is as thick as its skin says, and ends in the middle of its round end (L049) |
| L050 | A blocky character was drawn for a name while the files had a character of that name, so its hands had no fingers. | #2191 | `apps/web/src/agent/acting/make.test.ts` › a character in the files is told about when one was drawn in its place (L050) |
| L051 | A shot of a hand showed the side of the machine it was at, and a close shot a lamp post, as the camera knew only of people. | #2192 | `apps/web/src/agent/acting/sight.test.ts` › the camera stands where no machine and no lamp post hides one person or their hand (L051) |
| L052 | A card that went into a machine could not be taken out again, so the same animation was sent four times and refused. | #2192 | `apps/web/src/agent/acting/things.test.ts` › what went into a machine comes out of it again, into the hand, and is there once (L052) |
| L053 | Fingers went 4 cm into a roll of paper with `grip: handle`, as every handle was taken for 6 cm thick at most. | #2192 | `apps/web/src/agent/acting/things.test.ts` › a thing with a handle is as thick as it is where the hand is (L053) |
| L054 | The camera of a hand went down with it to the knees while the card came out of the machine. | #2196 | `apps/web/src/agent/acting/things.test.ts` › the camera of a hand stays where the hand was of use and does not go down with it (L054) |
| L055 | The wrist was bent by 62 degrees while a card went into a machine, as the body stood on the wrong side of the hand. | #2196 | `apps/web/src/agent/acting/things.test.ts` › the forearm runs straight on into the hand that puts a card in, wherever they come from (L055) |
| L056 | An elbow was 14 cm inside a round belly for three seconds, so the forearm looked cut off, and nothing told about it. | #2197 | `apps/web/src/agent/acting/things.test.ts` › no elbow goes into a round belly, whatever the hand does before it, and it does not jump out of the way (L056) |
| L057 | The camera of a hand went through the shirt of whoever turned away from a machine, just before the next shot. | #2198 | `apps/web/src/agent/acting/things.test.ts` › the shot of a hand gives way to the next one when its body turns away, not after the camera went through it (L057) |
| L058 | The hand hung down from the arm, bent like the neck of a swan, when money or a book was held out level. | #2199 | `apps/web/src/agent/acting/things.test.ts` › money is held out level in line with the arm, and taken so from its other end (L058) |
| L059 | The camera of a hand hunted after it down to a pocket and up again, and had it out of the picture both times. | #2201 | `apps/web/src/agent/acting/things.test.ts` › the camera of a hand waits for one that is at a pocket for a moment, and goes along with one that stays elsewhere (L059) |
| L060 | A clip was moved to mend a word that its cut only touched, and lost its last word. | #2202 | `apps/web/src/agent/review.test.ts` › a cut that comes a frame's rounding into a word is no cut word, as cut: words would leave it (L060) |

## Scorecard

The scorecard counts what an edit pass left behind in a saved project. Use it to compare two passes over the same recording, for example before and after a change to a prompt, a tool description or the model. It is opt-in and never runs in CI: it needs real projects on disk.

```sh
cd apps/web
bun run agent scorecard --project-id BEFORE[,BEFORE2...] --against AFTER[,AFTER2...] [--pictures] [--usage FILE] [--json]
```

`--project-id` and `--against` take one project per recording, in the same order, so each recording is edited once by each side. With several pairs, the scorecard also adds them up. Without `--against`, it scores the projects on their own. It reads the saved files like `draft-check`, so the editor does not need to be open, and it changes nothing.

| Row | What it counts |
| --- | --- |
| seconds, words played | The length of the edit and the words it keeps. These describe the edit and are not graded. |
| clipped words | Clip edges that cut into a spoken word, by more than the word cuts' 0.02 s tolerance. |
| repeats | Restarts: one to three words said again within a second, as in "I think I think". Fillers are left out. A repeat the script wants also counts, so compare the two sides rather than aim for zero. |
| fillers | Hesitation sounds still played, as `silence-plan` finds them. |
| dead air, dead air seconds | The pauses `silence-plan` would still cut with its default settings, from the stored words alone. |
| sound without words | Audible clips with no stored words. Dead air under them is not checked. |
| flashes, motion jumps | The flashes and keyframe jumps that `draft-check` reports. |
| picture: KIND | With `--pictures`: the picture findings of `draft-check --pictures`, per kind. This decodes the footage, so it is slower. Its default timeout is 300 seconds. |
| input tokens, output tokens, cost (USD) | With `--usage FILE`: a JSON file such as `{"PROJECT_ID": {"inputTokens": 120000, "outputTokens": 8000, "costUsd": 0.42}}`, written from the agent's own usage report. |

Lower is better on every graded row. With two sides, the table shows the change and says `better` or `worse`. `--json` also lists the first places of each mistake in timeline seconds, so you can look at them.

To decide whether a rule in `AGENT.md` or a tool description is still needed, edit the same recordings with and without it and compare the scorecards. A rule whose removal changes nothing can go. A mistake that comes back belongs in the ledger above, with a test.
