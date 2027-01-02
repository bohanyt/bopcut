# How clips and tracks sound

The rules and the settings of sound. Playing and measuring it is JavaScript: it reads the settings here from the project (`picture` hands them on with every sound), and it sends what it measured with a message.

Every message is one step. Times are seconds, loudness is decibels. `"clip"` names one clip, `"clips"` several or `"all"`. Locked clips stay and are named in the answer. A person's interface sends `"person":true`: without it a message comes from an AI, which leaves alone what a person set unless it says `"over":true`.

| Message | Fields | Does |
|---|---|---|
| `sound.kinds` | `effect` | The effects with their styles, a line each. With `effect`: its settings, their limits and what they are when not sent |
| `sound.read` | `clip`, `clips` | How clips sound, a line each. One clip: its effects with their settings |
| `sound.set` | clips; any of `volume`, `louder`, `fadeIn`, `fadeOut`, `pitch`, `muted` | Volume from -60 to 20 dB. An agent's 0 where it is 0 is refused, as it mostly means silent. `louder` moves the volume and its keys alike |
| `sound.mute` | clips or `track`; `on` | Silent, or with `"on":false` heard again |
| `sound.effect` | clips or `track`; `effect`; `style`, settings, `on`, `remove` | Adds an effect, changes it, switches it off, takes it out |
| `sound.order` | clips or `track`; `order` | The order of the effects, first to last |
| `sound.clear` | clips or `track` | No effects |
| `sound.copy` | `from`; clips | The effects of one clip for others, or for the rest of its track |
| `sound.denoise` | clips; `strength` or `amount`, `off`, `floor` | Steady noise out of recordings: hiss, hum, a fan |
| `sound.clean` | clips; `measured`, `try`, `once` | Gate, equalizer, compressor and de-esser for a voice, and its loudness, in one step |
| `sound.normalize` | clips or `media`; `to`, `once`; `measured` | One loudness for several clips: `"voice"` (-16 LUFS, the usual), `"music"` (-14) or a number. Without `measured` it answers `needs`, and the server listens to the clips (`server/hear.js`) and sends it again |
| `sound.duck` | clips; `speech`, `amount`, `attack`, `release`, `off` | Music down while somebody speaks: at the times in `speech`, else at the words of the captions, else at the words of the recordings that are heard (`media.words`). For a person also where a voice without words is heard, which the page measures (`voices.blood`); the answer names the clips that were taken for a voice |
| `sound.beats` | `clip`; `at`, `bar`, `drop`, `hidden`, `off` | Keeps the beats of a song; without them it says when they are, and has them found first when nobody did |
| `sound.cut_to_beats` | `clips`, `every` or `length`, `song`, `ripple` | Clips one after another, each until a beat. `length` picks how many beats each plays, so that together they come nearest to so many seconds, and the last one ends there. One between them that is not named keeps its length. `song` is the clip of the song: its beats show from then on, and `at` and `bar` give them when nobody found them yet. A person who sends neither number keeps about the length there was |
| `sound.pulse` | `clips`, `amount`, `every`, `from`, `to`, `off` | The picture jumps closer on the beats and falls back until the next one, 0.3 s at most: a zoom of its own on each clip, with `pulse` among its settings, beside any other zoom. Without `clips` all pictures of the main track. Sent again it takes the place of the one before |
| `sound.velocity` | `clips`, `fast`, `slow`, `every`, `off` | A video plays fast and turns slow on the beats, for 0.4 of the way to the next one: a speed ramp made for where the beats are now. The clip stays as long as it is, and its own sound is silent. With too little left in the file `fast` gets lower. Without `every` the slow moments are at least 1.2 s apart |
| `sound.snap` | `at`; `to`, `reach`, `clip` | The nearest beat, word, clip end or note |
| `sound.apart`, `sound.together` | clips | The sound of a video as a clip of its own, and back |
| `sound.recording` | `clip` or `media`; `number` | Which audio track of a recording plays, from 0, in all its clips and in those that come later |
| `sound.split_tracks` | `clip`; `count` | Every audio track of a recording as a clip of its own. `count` is how many there are, for a file the project does not tell it of |
| `sound.separate` | `clip`, or `media` with `start`, `end`, `number`; `stop`, `parts` | The voice of a recording apart from what plays under it: two sounds right under the clip, which is silent then. Of a file only the two files |
| `sound.speak` | `text` with `at`, or `clip`, `clips`; `voice`, `style`, `speed`, `track`, `anew`, `stop`, `voiced` | Words as a voice. Texts of the timeline are read where they begin, and get the times of their words from it. `text` without `at` is only a file |
| `sound.take` | `media`, `length`, `at`; `name`, `track`, `again` | A recording on the timeline, on an audio track with room. `again` names the clip it is another take of: it gets that place, and the clip remembers both. Sent twice, it is done once |
| `sound.typing` | `clip`; `volume`, `track`, `typing` | A click for each letter of a text that types itself, on the track `Typing` or the first of `Typing 2`, … that is free |
| `sound.beep` | `parts`, or `from` and `to`; `clip`, `clips`, `volume`, `typing` | A tone in place of what is said then, on the track `Beep` or the first of `Beep 2`, … that is free. The clips that say it are silent for that long: those that are named, or what is heard then on the main track. Without an end it is 0.6 s |
| `sound.unheard` | `from`, `to`; `covered` | The short sounds that others cover, a line each with what brings them out |
| `sound.script` | `media`, `script`, `length`; `lines`, `keep`, `check`, `at`, `name` | One recording of the whole script: each line of the film gets its part of it, and the film follows. See "The whole script again" |
| `sound.takes` | `clip` | The voices that were recorded here, each with its takes. A voice cut into pieces is one voice: "in 3 clips" |
| `sound.choose_take` | `clip`, `take` | Another take plays, by its number from 1 or its file. Answers how long it is |
| `sound.tighten` | `clip`; `pauses`, `longest`, `leave`, `whole`, `at`, `plays` | Long silences inside a recording get short, and its parts move up. Without `pauses` they are between the words of the file. `"whole":true` with `at`, and `plays`, the file: only when nobody changed the clip since, nor plays another take. Then the silence after the last word goes too |
| `sound.line_up` | `clips`; `places`, `move` | Recordings of one moment in place by what they heard. `"move":false` only says how far each is off |
| `sound.find` | `query`; `kind`, `sources` | Sounds (`effect`) or songs (`music`) by name, the best first, with what to send for each |
| `sound.use` | `source`, `ref`, `at`; `kind`, `volume`, `seconds`, `track` | One of them on the timeline |
| `sound.credits` | | The lines for the description of the video: who made the sounds that are heard and ask for it |
| `sound.take_name` | `first`, `last`, `lang` | The name for the next take: "Voice 3", or "Voice 3 · A03–A05" with the codes of the lines of a script |
| `sound.take_files` | `script` | Which takes to save as files, and under which names. `missing`: the lines of the script nobody recorded |

A field of the wrong kind is refused by its name. A number or a switch in quotes counts, and `null` is as if it were not there. `guides.txt` is what an agent reads: one line to copy for each job.

```json
{"do":"sound.effect","clip":"take","effect":"reverb","style":"bathroom","mix":20}
{"do":"sound.effect","clips":["take","b"],"effect":"radio"}
{"do":"sound.normalize","measured":{"take":-23.4,"b":-19}}
{"do":"sound.duck","clip":"song","speech":[[0.5,3.2],[4,7.1]]}
```

## Measuring

`measured` has the loudness of each clip as it sounds now: a number in LUFS, `null` for silence, or `{"lufs":-22,"peak":-4}`. Where an effect holds a clip back, its loudness does not follow its volume. Then the answer is `{"measure":{"take":6}}` and nothing changed: measure `take` with its volume 6 dB higher, and send the same message with `"take":{"lufs":-22,"tries":[[6,-19]]}`. After two corrections at most it is done. `misses` in the answer is how far a clip stays from the level, `over` the clips whose peak goes above 0 dB. `"once":true` does it with the first measure.

For `sound.clean` the measure is of the clip with its new effects: `"try":true` answers their settings.

## In the project

| Setting of a clip | What |
|---|---|
| `volume`, `muted`, `fadeIn`, `fadeOut`, `pitch` | dB, a switch, seconds, seconds, semitones |
| `noiseFloor` | The noise of a recording, heard once: the power of a hertz in each of 66 bands, in decibels. `web/sound/noise.js` makes and reads it |
| `audioChain` | The effects in their order: `noise`, `gate`, `eq`, `comp`, `sat`, `deess`, `fx`, `rev`, `limit`, with commas |
| `noise…`, `gate…`, `eq…`, `comp…`, `sat…`, `deess…`, `audioEffect…`, `rev…`, `limit…` | Their settings: `kinds.blood` has every key |
| `sound.beats` | `{"at":[seconds of the file],"bar":0}`: `bar` is the first beat that begins a bar |
| `voice.was` | On a clip that a take moved so that what it belongs to can't be read from its place any more: for each such line what it was tied to, its volume keys too, and how much its file is too short. It counts while one end of the clip lies to its line as the take left it: what somebody cut off since stays off, and a clip that was put somewhere else is taken as it lies |
| `voice.notes` | The same for free notes over a line, on the clip of the line |
| `voice.own` | `[{"media","volume","captions"}]`: what belongs to the takes that don't play, on the clip of the line: the volume drawn over it and its captions, as edits. A take that is chosen has its own again |
| `voice.stands`, `voice.slowed` | On the last picture of a video that stands still to the end of a line, and on a video that plays a little slower for it: what it takes to have it as before (`hold.blood`) |
| `voice.takes` | `[{"media":"voice-1","length":3.2,"name":"Voice 1"}]`: every take of a recorded voice, in the order they were made. The clip plays one of them. `"part":[from,length,file]`, in ticks, for a take that is a part of its file |
| `voice.caption` | On a caption: when it and its words were shown with each take of its line, so that a former take has it back |
| `sound.typing` | The text whose typing this sound is, by its id |
| `sound.beep` | This sound is a beep of `sound.beep`: another one at its moment takes its place |
| `sound.track` | Which audio track of the recording plays, from 1. Left out for the first, 0 |

A track has the same settings of effects in its `audioFx`. The project keeps the chosen audio track of a file in its settings too, `audioTracks`: `core` gives it to every clip that a message puts in (`Project.with_audio_tracks`). An interface that puts clips in with edits of its own calls the same function.

## The Sounds tab

`sound.panel`, `sound.press`, `sound.typed`, `sound.moved` and `sound.drop` are for the page (`contracts/features.md`, "A panel"), not for agents. Every press is the step of a message above, as a person's. Dragging an effect heading sends `sound.moved` once, with the key it lands before in the body.

- **In the bin:** a tile for each sound of the project, to press or to drag onto the timeline. The server gives the files (`wants.txt`). Without them it shows the sounds that clips play. A tile without a `length` is grey: a clip needs one.
- **In the settings,** while a selected clip has a sound: volume, no sound, fades, pitch, clean voice, loudness, each effect with its styles and settings, beats. The parts are those of the first selected clip; a change goes to all of them, and one of an effect to those that have it. The slider of a volume with keys moves all its keys.
  - The volume of one clip under the playhead has the mark for a keyframe. A clip with keyframes also shows the volume at the playhead: typing one there puts a keyframe. A key within half a frame of the playhead counts as there. The last one that goes leaves the clip its volume. The keys are those of `animation.keys` and `animation.delete`.
  - "Effects of the whole track" stands last, while all selected clips are on one track: the same parts, with `bus:` before their keys.

  - With several clips: "Line up by sound" (what stays where it is, and why, comes back as `told`, in the language of the page), "Make a multicam clip" for recordings that play at the same time, and "Cut to the beats" for clips that follow each other while a song with beats plays.
  - A clip of a file with several audio tracks says which one plays, and splits them. The files say how many as `"audio"` in `media`.
- **On the timeline,** `"place":"timeline"` answers no parts but `{"clips":[{"clip","beats","bar","plays"}],"tracks":[…]}`: the beats of each clip in ticks from its start, `bar` the first of them that begins a bar, which audio track plays, as `"1/2"`, and the tracks with effects. The editor draws them, and a drag sticks to beats that are drawn (`editor/heard.blood`).

**Without effects.** "Hear it without effects" changes nothing in the project. It answers `"dry":{"clips":["a"],"on":true}`, or `"tracks"` for a whole track. The page plays them so (`web/sound/ear.js`) and tells what it does as `"dry":{"clips":[…],"tracks":[…]}` with the next message. An export always has its effects.

**What has to be heard first.** "Clean voice", the two of loudness and "Find the beats" change nothing yet. They answer

```json
{"needs":["measured"],"clips":["a"],"settings":{"a":{"gateOn":true}},"send":{"do":"sound.clean","scene":"s","clips":["a"],"person":true}}
```

The page hears `clips` (`web/sound/README.md`: `measure.loudness`, `measure.beats`), with the effects of `settings` in place of their own when it is there, and sends `send` with the result: `"measured":{"a":-23.4}`, or for `"needs":["beats"]` the `"at"` and `"bar"`. "Reduce noise" needs the `"floor"` of each file in `"rooms"`: `{"file":"rec#2","media":"rec","number":2,"parts":[[0,25]]}` names the audio track and the seconds to listen to, and `"floor":{"rec#2":"-70 -71 …"}` is what comes back, null where nobody hears a noise. With `"needs":[]` there is nothing to hear: `send` goes out as it is, and the server fills in what it lacks. When the answer has `"measure"`, it measures again as under "Measuring" and sends once more.

## Recording a voice

The recorder is in the page, `web/voice`: microphone, countdown, file, upload. Here are its parts in the tab, and what a take does to the timeline. The page sends what the recorder is doing with `sound.panel`, `sound.press` and `sound.typed`:

```json
{"recorder":{"phase":"review","told":"take-quiet","take":2,"takes":2,"saves":2.4,"tighten":false}}
```

| Field | What |
|---|---|
| `phase` | `idle`, `setup`, `count`, `starting`, `recording`, `saving`, `review`, `recovery`. Without `recorder` the tab has no part for it |
| `told` | What it has to say, as a word: `opening`, `listening`, `quiet`, `good`, `silent`, `loud`, `denied`, `none`, `busy`, `unplugged`, `away`, `take-loud`, `take-quiet`, `take-gaps`, `take-silent`, `before`, `failed`, `filed`, `tighten`, `gone`. The sentences are in `recorder.blood` |
| `devices`, `device` | `[{"id":"a","name":"Desk"}]`, and the chosen one |
| `countIn`, `quieter`, `ready` | Seconds to count down, less noise, whether "Record" can be pressed |
| `count`, `seconds` | What the countdown shows, how long it records already |
| `take`, `takes` | Which of the takes of this clip plays, from 1, and how many there are |
| `saves`, `tighten` | How many seconds of pauses it would take out, and whether it will |
| `retry` | Whether saving can be tried again |

A press of these parts (`record:start`, `record:keep` and so on), and "Record it again" at a clip with takes, changes nothing in the project. It answers what the recorder is to do: `{"recorder":{"do":"start"}}`, with `value` for a choice, and with `ticks`, where the clip begins, for another take of it. The recorder then sends `sound.take`, `sound.tighten` and `sound.take_name` itself.

Another take only goes in place of a clip that nobody cut, trimmed, moved or locked. Otherwise it gets a clip of its own at the same time, and nothing is lost. With `"instead":true`, as the script sends it for a line that is said again, it goes in place of all pieces the voice was cut into.

The recorded lines after a take move with its end, in the same step and on all tracks that are not locked, when another take is longer or shorter, and when its pauses are closed as it is kept. All go as far, so every pause stays, and a take of the first length brings everything back. With `"between":true` a new take is a line among others: those after it make room. Where something else, as a song, is in the way, a line goes to another track. Where a locked line is, the take does, and nothing moves.

The captions of a clip go when another take plays in it, for they have the words of the one before: the answer says how many as `"captions"`. They come back when that take is chosen again, and so does the volume that was drawn over it. A new take has the volume of the one before, and fades out at its own end.

What lies over the lines goes along (`along.blood`). A clip of another track that begins with a line, or between it and the next, moves as far as that line. After the last line that is what follows within two seconds, and all after it; what ends with the film goes on ending with it, and a fade at the end of a song goes with that. So does one that comes in up to half a second before it and is over it for longer than before it. One over the line that is said again gets longer or shorter with it, and one that ends with a line, or touched the next clip, still does. When less than a quarter of a second of a picture in it would be left, all in it move closer together, and a title is over with its line; a longer take brings them back. What was put to the end of the last line goes with that end, and so does all after it. A picture over several lines ends where it did in the last of them, and its keyframes go with the lines. The sound taken out of a video goes its way. A song or a long video under everything stays, and so do the clips under a new line; the volume keys over moved lines and the notes go along. `"stays":true` in the answer means that something could not: it is locked, or a clip that stays is in its way. A video of the main track that is too short for its line plays up to 15 % slower, or its last picture stands still to the end of the line, on a clip of its own: `"still":[{"line":"A01","at":6,"long":1}]` tells where (`hold.blood`). The next take does without it. A gap that was there before stays. `"gap":true` means that a song or a video on another track is too short for the lines now, or that two pictures that touched have nothing between them, `"apart":true` that a transition does not show, for its two clips no longer touch. Where a file was too short it shows again when they do.

A new take stands on the track of the take before it while that has room, so that what is said line after line stays together. `sound.lines` tells which lines of a script are on the timeline, by the names of the takes that play.

### The whole script again

`sound.script` (`script.blood`) gives every line its part of one file, in one step: read in one go at the microphone, by another voice, or brought in. A take is a part of its file then, and the former ones stay to choose. Each line is done as if it were said again alone, so the same things go along; `script_tests` compares the two on random films. What `along.blood` remembers for every line after every take is done once for all, which makes 200 lines a matter of two seconds.

- **Which seconds are which line.** `"lines":[["A01",0.2,3.1]]` says so, as the recorder does. Without it the words of the file are compared with the script (`match.blood`): the last whole reading of a line counts, the order does not matter, and a line needs half of its words. Nothing is guessed in silence. The answer tells `missing` (not read, so what says them stays), `again`, `differs`, `besides` (said, and in no line), `added` (it had no voice, and was put between its neighbours), `locked`, `speed` (a clip with another speed plays at the recorded one now), `rough`, and `beside`: names of what still plays and may say an added line, as a sound whose words nobody knows, or a video.
- **The voice that is there.** Lines go by the codes in the names of the takes. A take of several lines is cut into them, by its words, or by its letters, which is `rough`. A voice that came as a file is found by its words, at any speed; where it is locked its lines keep it, and where it is muted it counts as not there.
- **Captions** of a line stay on their track and go to the words of the new voice. Where those are not known they are spread over the line (`spread`) and marked as a guess.
- `"check":true` answers the same and changes nothing. `"keep":["A07"]` leaves a line its former take, with the new one among its takes. `voices` has each line that changed: `{"line","clip","at","end","was"}` in seconds.

In the page, the card of the script has "Record all again" and "Voice from a file" (`web/new-voice.js`).

## Lining up by sound

Two cameras, or a camera and a recorder, that heard the same moment. The page listens to the whole files (`web/sound/align.js`), and `sound.line_up` moves the clips. Without `places` it answers `"needs":["places"]` with the clips to hear; `send` with the result is then the step.

```json
{"do":"sound.line_up","clips":["cam","mic"],"places":{"cam":{"at":0,"sure":true,"agreement":1},"mic":{"at":-1.234,"sure":true,"agreement":0.93,"drift":0.01}}}
```

- **`places`:** `at` is when the file of a clip began, in seconds on a clock they share. `{"why":"no-sound"}` for a silent one. One that is missing or not `sure` stays where it is: a place is never guessed.
- **Who stays:** the first of them on the main track, else a locked one, else the longest.
- **Every piece** of a file goes along, and sound that was taken out of a video. Clips land on whole frames; half a frame off counts as in place. What has no room on its track gets one beside it. What would begin before the timeline is trimmed there (`trimmed`).
- **The answer:** `stays`, and `clips` with `by` (seconds), `confidence` (0 to 1), `drift` (how many seconds the two clocks run apart over what they share; the clip is right in the middle of it), and `why` for one that stayed: `weak`, `no-sound`, `cut` (its pieces no longer lie as they were recorded), `speed`, `locked`, `outside`, `kept` (a person placed it; `"over":true` moves it). Of one that is `locked` or `kept`, `by` is how far it is off. `told` says it for a person.

## Typing sound

A text with the animation `typewriter`, or keyframes for `typewriter`, gets a click for each letter it shows or deletes. Without the files `sound.typing` says what to make, and `send` with them is the step:

```json
{"needs":["typing"],"clips":["title"],"keys":10,"sounds":[{"name":"Typing · title","length":1.03,"keys":[[0,"letter"],[0.1,"letter"]]}],"send":{"do":"sound.typing","scene":"s","clip":"title"}}
{"do":"sound.typing","clip":"title","volume":-4,"typing":[{"media":"m7","length":1.03}]}
```

- **The clicks** are `typing(keys)` of `web/sound/typing.js`: `"letter"`, `"space"` (deeper) or `"back"` (lighter), each with its second in the file. The files go to the project in the order of `sounds`, as ones in which nobody speaks (`heard`).
- **The times** are those at which the picture shows a letter more or less. Letters nearer than 80 ms share a click. A space takes no time on the screen, so its key is halfway between the letters beside it, where they are 160 ms apart or more.
- **Two seconds without a letter** begin another sound. Each clip begins on the frame at or before its first key.
- **Once more** after the text changed: the sound of this text that begins at the same moment is replaced and keeps its volume, unless `volume` says another. The setting `sound.typing` of a sound's clip names its text.
- **When the text changed while the sounds were made,** it asks for them again.

## A beep

`sound.beep` asks for its tones as `sound.typing` does for its clicks, with `"needs":["typing"]`: a key `[0,"tone",0.8]` is a tone of 1000 Hz for 0.8 s. The silence is keys of the volume at -60 dB, 10 ms down and 10 ms up; the keys that were there before and after stay. A person presses "Beep over it" in the settings of a clip of 3 s or less.

## The voice apart

"Separate voice" in the menu of a clip or in its settings. `sound.separate` says which part of which file it is about, and with what the server made of it (`server/separate.js`) it is one step:

```json
{"needs":["parts"],"clips":["take"],"name":"take","media":"m1","number":0,"from":5,"to":15,"send":{"do":"sound.separate","scene":"s","clip":"take"}}
{"do":"sound.separate","clip":"take","parts":{"media":"m1","number":0,"from":5,"to":15,"by":"words","voice":{"media":"m7","length":10},"background":{"media":"m8","length":10}}}
```

- **The two sounds** are on two new tracks right under the clip, for a video right under the main track. They have its volume, fades, pitch, keys, speed and effects, and those of its track. The clip is muted. One undo takes all of it back; the files stay in the bin, and the same part again uses them.
- **Without a program** the server goes by the words of the file: `server/voice-apart.js` learns from the moments without words what plays there, and takes that away from under the words. It needs about a second without words in the part. What is much louder than the music and not like it, as a laugh, belongs to the voice. In stereo a voice in the middle is taken out of the middle only. `by` is `"words"`.
- **`BLOOD_SEPARATE`** (or `BOPENCUT_SEPARATE`) names a program of the person's own: `PROGRAM --in IN.wav --voice VOICE.wav --background BACKGROUND.wav`. It needs no words and is always used once it is set. `by` is `"command"`.
- **The two add up** to the sound, sample by sample, when it is done here. At most 3 hours at once.
- **Meanwhile the person goes on.** A button at the edge says how far it is, with "Stop" behind it (`web/separate.js`, `web/runs.js`); an agent sends `"stop":true`. A clip that plays another part by then, or is gone, stays as it is, and the files are in the bin.
- **How well,** on a made-up band 6 dB under a made-up voice: the music is about 19 dB quieter while somebody speaks and gone in the pauses, and the voice loses less than 1 dB. Of plain noise 9 dB go. `node check/separate.mjs` measures it.

## A voice from text

"Voice from text" in the Sounds tab opens a card (`web/speak.js`) with the words to say, the voice, how it sounds and "Speak": the voice begins at the playhead. "Read aloud" in the menu of a text and in its settings reads the selected texts with what was chosen last. `sound.speak` says what to speak, and with what came back (`server/speak.js`) it is one step:

```json
{"needs":["voiced"],"clips":["title"],"texts":[{"clip":"title","text":"Who wins?","start":240000,"duration":600000,"trim":0}],"send":{"do":"sound.speak","scene":"s","clips":["title"]}}
{"do":"sound.speak","clips":["title"],"voiced":[{"clip":"title","text":"Who wins?","start":240000,"duration":600000,"trim":0,"media":"m7","length":0.8,"words":[["Who",0,0.3],["wins",0.4,0.7]]}]}
```

- **Who speaks:** Google or OpenRouter, with a key of the person's own. The card asks for it when there is none; it stays in a file of this computer, and an agent never sees it. A key given for the words of recordings (`/speak/words`) reads aloud too when its service can; a key for voices never sends a recording away. Which of their models speaks and which one listens is asked of the service: the newest that can. `BLOOD_VOICE_MODEL` and `BLOOD_WORDS_MODEL` name others.
- **`BLOOD_TTS`** (or `BOPENCUT_TTS`) names a program of the person's own, which is used in place of a service: `PROGRAM --text-file IN.txt --out OUT.wav --words OUT.json [--voice ID] [--speed N]`, and `PROGRAM --list-voices` for its voices.
- **Twelve voices** of the services, `Kore` when none is named. `style` is up to 500 characters on how it sounds. `speed`, from 0.5 to 2, is for a program that can do it.
- **The words' times** come from sending the voice back once to be written down with times. They are the words of the file, as with any recording, so captions can be made of it. Without them the voice comes all the same, and the answer says so.
- **A text of the timeline** gets these times too when the voice says its words and is through before the text ends: then its words come one by one with the voice. What stands out goes on standing out. An agent leaves the times of a text alone that a person wrote.
- **On the timeline** it is on the track `Narration`, or the first of `Narration 2`, … with room. The next voice of a text takes the place of the last and keeps its volume; `sound.reads` in the sound's clip names the text.
- **The same words in the same voice** are the same file and cost nothing again. `anew` with another number reads them once more, as each "Speak" on the card does.
- **Meanwhile the person goes on,** as with the voice apart (`web/runs.js`). A text that changed by then gets no voice; the file is in the media.
- At most 5000 characters at once, and 100 texts.

## Sounds nobody hears

A short sound under a voice or a song. `sound.unheard` says which to listen to: clips of at most 6 s, from a file of at most 10 s, that play together with another sound; the first 100, and all of each, also outside `from` and `to`.

```json
{"needs":["covered"],"sounds":[{"key":"boom","from":2,"to":3},{"key":"comp/pop","from":3,"to":3.2}],"send":{"do":"sound.unheard","scene":"s"}}
{"do":"sound.unheard","covered":{"boom":13,"comp/pop":null}}
```

`covered(alone, rest)` of `web/sound/measure.js` hears each: `alone` is that sound, `rest` everything else from `from` to `to`, both as loud as they play there. Its `raise` goes back under the sound's `key`, `null` when it is heard. A key names the compound clips around a sound first. The answer has 6 lines at most. When the volume that is needed is above the loudest a clip can have, with the compound clips around it, the line says to lower the rest.

## Finding sounds

The server asks the sources and fetches the file. What fits, what may be used and what a person reads is decided here. Two things are filled in by the server, always its own: one that a caller sends is thrown away.

```json
{"do":"sound.find","query":"vine boom","kind":"effect","found":{"results":[{"source":"openverse","ref":"o1","name":"Vine boom","tags":["meme"],"seconds":1.2,"by":"Ana","page":"https://…","preview":"https://…","licence":"by","licenceUrl":"https://…"}],"errors":[{"source":"myinstants","why":"…"}]}}
{"do":"sound.use","source":"openverse","ref":"o1","at":2,"fetched":{"id":"m9","name":"Vine boom","length":1.2,"credit":{"licence":"by","licenceUrl":"https://…","by":"Ana","title":"Vine boom","page":"https://…"}}}
```

- **Sources:** for an effect `library`, `myinstants`, `openverse`; for music `library`, `online`, `openverse`. Of a result only `source`, `ref` and `name` have to be there.
- **Order:** the words side by side in the name, then all in the name, then in name and folders, then what a site found by something else. Of the library only what has every word. At most 24.
- **Licences:** CC0, public domain, CC BY and CC BY-SA. Never NC or ND, and from `openverse` never one without a licence. `sound.use` looks again at `fetched.credit`. For the other sources no licence is known: whoever uses them answers for it.
- **Credits:** the project's files keep `credit`, and `sound.credits` reads it from `media`. Only what is heard counts, inside compound clips too, each line once, in the order it plays. With CC BY-SA the answer says that the video has to be shared alike.
- **In the tab:** two fields to type in, a tile for each sound found, and at the end the credits. The page holds what was found: when an answer has `"finding"`, it keeps it in place of what it had, and sends it with `sound.panel`, `press`, `typed` and `drop`. A typed search answers `"finding"` with `"waiting":true` and `"send"`, the `sound.find` to send; when that is refused, the page takes `waiting` out. A tile has `"listen"`, the address to play it from. An answer with `"copy"` is a text for the clipboard.

## Own values

These are nobody's yet but this package's. A person should judge them by ear; each is one line in the file named.

| What | Value | Where |
|---|---|---|
| Equalizer, "flat" | nothing | `kinds` |
| Equalizer, "podcast" | cut below 70 Hz, +2 dB at 120 Hz, -2 dB at 350 Hz, +2.5 dB at 4000 Hz | `kinds` |
| Equalizer, "warm" | +3 dB below 160 Hz, -2.5 dB above 8000 Hz | `kinds` |
| Equalizer, "less mud" | cut below 60 Hz, -4 dB at 300 Hz, Q 1.3 | `kinds` |
| Equalizer, "telephone" | 420 to 3300 Hz at 24 dB an octave, +4 dB at 1700 Hz | `kinds` |
| Equalizer, "old radio" | 220 to 4800 Hz at 24 dB an octave, +5 dB at 1400 Hz, Q 0.8 | `kinds` |
| Gate, "silence between words" | threshold -40 dB, reduction -60 dB | `kinds` |
| De-esser, "strong" | threshold -36 dB, at most 12 dB | `kinds` |
| Loudness that counts as reached | within 0.3 LU | `loudness`, `NEAR` |
| A silence that is long, and what stays of it | 0.6 s, 0.3 s | `takes`, `LONG_PAUSE`, `LEFT_OF_IT` |

## Behaviour and tests

| Behaviour | Test |
|---|---|
| Volume, fades, pitch, muting; several clips in one step | `volume_tests`: "volume, fades, pitch and muting…" |
| Volume with keys moves as a whole, as far as it has room | "louder moves the volume and all its keys alike…" |
| An effect gets all its settings, keeps them when off | `effects_tests`: "an effect is added with all its settings…" |
| Where a new effect goes; reading an old order; which orders are odd | "a new effect goes after…", "an order from a file…", "which orders are odd" |
| Voice changes and equalizer, named styles | "a voice is changed by its kind…" |
| Effects of a whole track, two tracks of one name, a locked one | "a whole track goes through effects of its own" |
| Copying effects to the rest of a track | "copying gives the other clips…" |
| One loudness; measured again when an effect holds back; silent, locked, short of it, over 0 dB | `volume_tests`: "clips get one loudness…", "a clip that an effect holds back…", "with a compressor…" |
| Noise reduction | `denoise_tests`; the effect itself: `check/sound/noise.mjs` |
| Clean voice | "a clean voice gets four effects…" |
| The Sounds tab: what it shows, each press, both languages | `panel_tests` |
| Effects of a whole track in the tab | "a whole track has effects of its own in the tab…" |
| Keyframes of the volume at the playhead | "the volume gets keyframes at the playhead" |
| Music under a voice | "music goes down before a voice…", "ducking listens to the captions…" |
| Beats stay on the music; kept, hidden, forgotten | `beats_tests`: "beats stay on the music…", "beats are kept with the song…" |
| Cut on the beats | the six tests from "clips play one after another…" to "sound that was taken out…" |
| Snap to words (#2265) | "a time snaps to the nearest beat or word" |
| Sound apart from its picture | `volume_tests`: "the sound of a video apart from it…" |
| Several audio tracks of a recording; the choice stays with the file | "every clip of a recording plays the audio track…", `core`: "a clip that a message puts in…" |
| Keys made by hand that ducking takes the place of are named | "ducking says which keys made by hand…" |
| Typing sound (#2268, #2278) | `typing_tests` |
| The voice apart: one step, in step at any speed and backwards, a clip that changed, a file alone, the button | `separate_tests`; how well: `server/tests/separate.test.mjs`, `check/separate.mjs` |
| A voice from text: one step, the times of the words, a text that changed, typed words, the buttons | `speak_tests`; the services, the key and a program: `server/tests/speak.test.mjs` |
| Sounds nobody hears (#2277) | `unheard_tests`; the hearing itself: `check/sound/listen.mjs` |
| Lining up: who stays, what moves along, trimmed, not sure, in place already, only measured | `lineup_tests` |
| Finding: order, licences, using, credits, the tab | `find_tests` |
| Takes of a voice: where one goes, again, choosing, tightening, names, files for a script, the recorder's parts | `takes_tests` |
| The whole script again: one step, the same lengths change nothing, former takes bring all back, captions, a take of several lines, a voice that came as a file | `script_tests`; which words are which line: `match_tests`; in the page: `check/subjects/new-voice.mjs` |
| What a person set, locked clips | `effects_tests`: "a locked clip stays…" |
| Fields of the wrong kind, numbers and switches in quotes, `null` | `effects_tests`: "a field of the wrong kind…" |
| Every line of the guide runs, and does what it says | `guide_tests` |

Not here, with the reason:

| Behaviour | Why |
|---|---|
| Captions leave music out (#2266), captions only where somebody speaks (#2272) | What the recognizer is given, and what it says: captions |
