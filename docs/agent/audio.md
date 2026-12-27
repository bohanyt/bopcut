# Agent guide: Audio and takes

Part of the [bopcut agent guide](../../AGENT.md): fades, ducking, voice isolation, take words, voice-over cuts, cuts that never chop a word, and lining up recordings by their sound.

## Audio fades

Audio clips and the sound of video clips accept `params.fadeIn` and `params.fadeOut` (seconds). The fade-in rises from silence and the fade-out falls to silence at the end of the clip. Both combine with `volume` and its keyframes, and they apply in playback, export and the waveform. They are edited in the Audio tab of the properties panel. Compound clips do not have fades yet.

Both also take `params.pitch`, a shift of -12 to 12 semitones (default 0; 12 is an octave) that does not change how long the clip is or when its words come. It goes on top of the clip's speed, whether or not that keeps the pitch (`maintainPitch`), and is the same in playback and export. The whole voice moves, so up sounds smaller and down bigger: 9 is a chipmunk, 3 a little higher, -3 a little deeper and -8 a monster. It suits voices and single sounds; a full song shifted far gets rough. It is not keyframed, and compound clips do not take it (clips inside one do).

Audio clips and the sound of video clips also take an audio effect: `params.audioEffect` is `muffled` (as if through a wall), `echo` (repeats 0.22 s apart), `radio` (a radio or phone voice) or `robot` (a metal voice without its melody), with `params.audioEffectAmount` from 0 to 100 (default 50; for muffled, more amount muffles more; for echo, louder repeats; for radio, a narrower and rougher voice; for robot, less of the voice it was). It works on the clip's sound after its volume, ends with the clip (an echo does not ring past its end, unless the clip has a reverb too), and sounds the same in preview and export. `none` or no `audioEffect` removes it; `params.audioEffectOff: true` switches it off and keeps its kind and amount. Neither is keyframed, and compound clips do not take it.

They also take an equalizer, which works before the audio effect. Each setting is stored only once it is set; a missing one keeps its default:

| Band | Settings (default) |
| --- | --- |
| Low cut (high-pass) | `eqLowCut` true/false (false), `eqLowCutHz` (80), `eqLowCutSlope` `"12"`, `"24"` or `"48"` dB per octave (`"12"`) |
| Low shelf | `eqLowHz` (100), `eqLowDb` (0) |
| Bells | `eqMid1Hz` (300), `eqMid2Hz` (1000), `eqMid3Hz` (3500); `eqMid1Db`… (0); `eqMid1Q`… (1; from 0.1, widest, to 18, narrowest) |
| High shelf | `eqHighHz` (8000), `eqHighDb` (0) |
| High cut (low-pass) | `eqHighCut` (false), `eqHighCutHz` (16000), `eqHighCutSlope` (`"12"`) |

Frequencies run from 20 to 20000 Hz and gains from -24 to +24 dB. A shelf or bell at 0 dB and a cut that is off change nothing. `eqBypass: true` turns the whole equalizer off and keeps its bands. A cut is 3 dB down at its frequency. A bell's `Q` sets its width: about 0.7 is wide and 4 is narrow. For a clearer voice, a common start is the low cut at 80 Hz with `"24"`, `eqMid1Db` -3 at 300 Hz and `eqMid3Db` +3 at 3500 Hz. The equalizer sounds the same in preview and export, and a change is heard at once while the clip plays. It is not keyframed, and compound clips do not take it.

After the equalizer comes a compressor, which turns loud parts down so a voice sits at an even level. It works the same way, a setting stored only once set:

| Setting | Parameter (default) |
| --- | --- |
| On | `compOn` true/false (false) |
| Style | `compStyle` `"clean"`, `"punchy"` or `"smooth"` (`"clean"`): see below |
| All ratios | `compAll` true/false (false): Punchy only, every ratio at once |
| Threshold | `compThreshold` dBFS where it starts, -60 to 0 (-18) |
| Ratio | `compRatio` 1 to 100 (4): 4 dB over the threshold comes out as 1 dB over; 100 is ∞, nothing over it gets through |
| Attack | `compAttack` ms, 0 to 300 in 0.01 steps (10) |
| Release | `compRelease` ms, 5 to 3000 (150) |
| Knee | `compKnee` dB, 0 (hard) to 24 (6) |
| Make-up gain | `compMakeup` dB, -12 to +24 (0) |
| Auto make-up | `compAutoMakeup` true/false (false): the gain that brings a 0 dBFS sound back to 0 dBFS (at most +24), used instead of `compMakeup` |

It reads the louder of the two channels and turns both down together. At 1:1 with no make-up gain it changes nothing. For speech, a common start is threshold -20, ratio 3, attack 5, release 100 and make-up +5; to catch only peaks, threshold -3, ratio 100, attack 0.5 and knee 0. A threshold, ratio, knee or make-up change while the clip plays glides there over about 10 ms, so it does not click; attack and release apply at once. The compressor sounds the same in preview and export, and a change is heard at once while the clip plays. Preview needs the editor opened over https or on localhost (the browser runs it as an AudioWorklet); elsewhere preview plays without it, says so in the section, and the export still has it. It is not keyframed, and compound clips do not take it.

`compStyle` gives the compressor the feel of a kind of hardware compressor, each written from how those are described to behave:

- `"clean"` does exactly what each setting says.
- `"punchy"` is fast, like a FET compressor: its ratio is the nearest of 4, 8, 12 or 20, attack runs 0.02 to 0.8 ms and release 50 to 1100 ms (settings outside are held to them), and the knee is a fixed 2 dB. It lets go faster after a short peak than after a long stretch of reduction, and adds a little soft grit only while it turns the sound down. `compAll: true` is every ratio at once: 20:1 with a hard knee and more grit. For shouts, a common start is threshold -14, ratio 8, attack 0.1 and release 120.
- `"smooth"` levels like an optical compressor: ratio 3, knee 10 dB and attack 10 ms are fixed, and only the threshold and make-up gain count. Its release is quick for the first half of the reduction, then slow, and slower the longer it has been working: after 5 seconds of steady reduction it takes much longer to let go than after 1 second. For a voice-over, a common start is threshold -26 and make-up +6.

A style change while the clip plays glides there too. The section offers presets for each style ("Catch sudden shouts" is Punchy, "Smooth voice-over" is Smooth).

Saturation pushes the sound into a curve that rounds off its peaks: a little warmth and density for a voice (a common step after the equalizer and compressor), more grit for music and sound design. It is stored the same way:

| Setting | Parameter (default) |
| --- | --- |
| On | `satOn` true/false (false) |
| Style | `satStyle` `"tape"`, `"tube"` or `"hard"` (`"tape"`) |
| Drive | `satDrive` dB, 0 to 24 (6): how hard the sound is pushed into the curve |
| Tone | `satTone` -100 (darker) to 100 (brighter) (0) |
| Mix | `satMix` %, 0 to 100 (100): the rest is the dry sound |
| Output | `satOutput` dB, -24 to +12 (0): the level after |

- `"tape"` is soft and even: it rounds off peaks.
- `"tube"` bends its two sides differently and adds mostly even harmonics: warm. The offset this leaves is taken out. Its curve is gentler, so at the same drive it comes out about 3 dB quieter than Tape.
- `"hard"` stays straight up to near full level, then goes flat within a short, smooth knee: gritty.

Drive raises the level going in, so a quiet sound gets louder by about the drive and loud parts are held near full level; set Output to bring the level back, so switching it off compares at the same loudness. At drive 0 a quiet sound passes nearly unchanged (Tape changes a -20 dBFS sine by under 0.1 dB). Tone changes only what the curve adds, above about 2 kHz, by up to 9 dB either way; a quiet sound and the low end are left as they are. Presets in the section: "Warm voice (subtle)" (tape, drive 4, tone -20, output -2), "Tape glue" (tape, drive 9, output -5), "Crunchy" (tube, drive 15, tone 30, mix 70, output -8) and "Lo-fi" (hard, drive 18, tone -70, output -12).

The curve runs at 8 times the sample rate, in its antiderivative form, so harmonics above half the sample rate do not fold back into what is heard (a 10 kHz sine at 48 kHz keeps them at least 60 dB down at any drive). That oversampling delays the clip's sound by 37 samples (under 1 ms at 48 kHz) while saturation is on, in preview and export alike, and the dry sound for Mix is delayed to match. It sounds the same in preview and export, a change glides and a style change crossfades while the clip plays (one made during a crossfade starts when it ends), and it needs the same https or localhost as the compressor for preview. It is not keyframed, and compound clips do not take it.

Reverb puts the sound in a place: a room around a voice recorded dry, a hall for music, a plate for vocals. It is stored the same way:

| Setting | Parameter (default) |
| --- | --- |
| On | `revOn` true/false (false) |
| Place | `revType` `"room"`, `"hall"` or `"plate"` (`"room"`) |
| Mix | `revMix` %, 0 to 100 (25): up to 50 the dry sound stays as loud as it was and the reverb joins it, as loud as the sound itself at 50; above that the dry sound goes down, and 100 is the reverb alone |
| Decay | `revDecay` s, 0.2 to 10 (1): how long it takes to fall by 60 dB |
| Size | `revSize` %, 0 to 100 (50): how far the walls are |
| Tone | `revTone` -100 (darker) to 100 (brighter) (0): how long the highs last beside the rest |
| Pre-delay | `revPreDelay` ms, 0 to 200 (10): the wait before it starts; 20 to 40 keeps a voice in front |

A room has reflections close together, a hall has them later and softer, and a plate has none and is dense and bright from the start. For speech, keep Mix under 30 and Decay under 1.5. Presets in the section: "Small room" (room, size 35, decay 0.5, pre-delay 0, tone -10, mix 20), "Bathroom" (room, size 20, decay 1.1, pre-delay 0, tone 80, mix 35), "Vocal plate" (plate, size 50, decay 1.4, pre-delay 25, tone 10, mix 18), "Concert hall" (hall, size 60, decay 2.4, pre-delay 25, tone 0, mix 30) and "Cathedral" (hall, size 100, decay 5.5, pre-delay 45, tone -20, mix 40).

Reverb is the one effect that goes on after the clip's end, until it has faded (the decay, the pre-delay and 0.15 s), in preview and export alike, so a word at the end of a clip is not cut off and a clip split in two sounds as one. It does not make the project longer: at the project's end it stops, so leave room there for a long one. Playback that starts after a clip's end does not have its fading reverb. A change glides while the clip plays; another place, size or pre-delay comes in after a short dip. Preview needs the same https or localhost as the compressor. It is not keyframed, and compound clips do not take it (clips inside one do).

Three more processors turn parts of the sound down by level, stored the same way. A noise gate quiets the room between words:

| Setting | Parameter (default) |
| --- | --- |
| On | `gateOn` true/false (false) |
| Threshold | `gateThreshold` dBFS, -80 to 0 (-45): under it, the gate closes |
| Turn down by | `gateReduction` dB, -100 to 0 (-24): how far a closed gate turns the sound down; 0 does nothing |
| Attack | `gateAttack` ms, 0 to 100 (1): how fast it opens |
| Hold | `gateHold` ms, 0 to 1000 (60): how long it stays open after the sound falls under the threshold |
| Release | `gateRelease` ms, 5 to 3000 (150): how fast it closes |

It listens to the louder channel and starts closed, so a quiet start is already down. Set the threshold between the room and the quietest words; -100 makes the gaps silent, while -12 to -24 keeps some room sound and sounds more natural.

A de-esser turns down only sharp S sounds:

| Setting | Parameter (default) |
| --- | --- |
| On | `deessOn` true/false (false) |
| Frequency | `deessFrequency` Hz, 4000 to 10000 (6000): it listens above it and turns down the sound above it |
| Threshold | `deessThreshold` dBFS, -60 to 0 (-30) |
| Max reduction | `deessAmount` dB, 0 to 24 (6): it turns the sound above the frequency down to the threshold, by at most this; 0 does nothing |

It catches an S in about half a millisecond and lets go over about 60 ms. Under the threshold the sound passes untouched, and the result is never louder than the original at any frequency. A deeper voice usually needs about 5000 Hz and a higher one about 7500 Hz.

A limiter keeps the clip under a ceiling:

| Setting | Parameter (default) |
| --- | --- |
| On | `limitOn` true/false (false) |
| Ceiling | `limitCeiling` dBFS, -24 to 0 (-1): no sample of the clip comes out over it |
| Release | `limitRelease` ms, 1 to 1000 (50): how fast the gain comes back after a peak |

It turns a peak down from its very first sample, with no look-ahead, so the clip keeps its timing. It does not make the clip louder; for that, raise `volume` or add a compressor's make-up gain before it. It holds the clip under its ceiling only as the last effect in the chain. The ceiling is per clip: several clips playing at once can still add up to more.

All three sound the same in preview and export, and a change is heard at once while the clip plays. Like the compressor, preview needs the editor over https or on localhost. They are not keyframed, and compound clips do not take them.

### Effect order

The noise gate, the equalizer, the compressor, saturation, the de-esser, the audio effect, the reverb and the limiter form the clip's chain, shown in the Audio effects tab top to bottom in the order they run. `params.audioChain` stores that order as names joined by commas: `gate`, `eq`, `comp`, `sat`, `deess`, `fx` (the audio effect), `rev` (the reverb) and `limit`, for example `"gate,eq,comp,fx"`. Without it, the effects run in the order just listed, which for an older clip is equalizer, compressor, audio effect, as before the chain existed. An effect that is at work but missing from `audioChain` runs in its usual place, so setting an effect's own parameters is enough; set `audioChain` only to run them in another order. A person adding an effect in the tab gets it in its usual place; dragging it elsewhere is allowed, and the tab shows a note when the gate or the equalizer comes after the compressor, an echo or the reverb comes before it, the reverb comes before the gate, or the equalizer, the compressor, saturation, the audio effect or the reverb comes after the limiter. To take an effect off, set it back to doing nothing (`compOn: false`, `satOn: false`, `revOn: false`, `gateOn: false`, `deessOn: false`, `limitOn: false`, `audioEffect: "none"`, every band flat) and leave it out of `audioChain`. "Hear without effects" in the tab is a preview comparison only: nothing is saved and the export keeps every effect.

For the same sound on a whole track, a person sets up one clip and presses **Use on the track's other clips** below its effects: every other clip with sound on that track gets its chain and settings in place of its own, in one Undo step. Locked clips stay as they are, and volume, fades and pitch are not part of it. **Paste attributes** gives another clip the copied clip's changed settings instead, on top of what it has.

### Normalize loudness

People can set clips to a loudness target with Normalize loudness, in the clip menu, in the Audio tab, and in the panel for several selected clips: Voice brings each clip to -16 LUFS, Music to -14 LUFS. It mixes each clip alone, as the export would play it (its volume, fades and audio effects, a muted clip or track counted as heard, a compound clip with everything inside it), measures it with the export's loudness meter (ITU BS.1770), and moves `params.volume`, and every `volume` keyframe by the same dB, so the clip measures the target. A clip with a gate, compressor, saturation, de-esser, limiter or the radio voice, or a compound clip, is measured again at its new volume and corrected up to twice by what a dB was seen to add, since its effects change that. All the chosen clips change in one Undo step. A silent or locked clip, one whose file cannot be read, and one changed while it was measured are left as they are, and the notice names them. It also names a clip that stays short of the target (its volume at +20 dB, or a limiter holding it) and one whose peaks go over 0 dB, which then wants a limiter. It is a button for people; agents set `params.volume` directly.

### Clean voice

Clean voice, in the Audio tab and the clip menu of an audio clip (not a library sound) or a video clip with its own sound, sets a voice chain in one step: the noise gate's Soften the room settings (`gateThreshold` -50, `gateReduction` -12), the equalizer's Clear voice settings, the compressor's Podcast voice settings and the de-esser's Gentle settings, each on. Effects the clip already has stay (the four it sets take these settings), one already in `audioChain` keeps its place, and a new one takes its usual place. The clip is then measured with that chain and its volume set as Normalize loudness sets it for Voice (-16 LUFS). The chain and the volume change in one Undo step, and each effect stays in the Audio effects tab to change. A silent clip, or one whose file cannot be read, gets the chain and keeps its volume; a locked clip, or one changed while it was measured, is left as it is. The noise gate only lowers the room between words; Reduce noise (below) takes noise out under the words too and stays its own tool, since it makes a new clip. Agents set the same parameters directly.

## Effects on a whole track

A track with sound takes the same effect settings as a clip, for all its clips together: `{"op":"track-sound","track":"Voice","params":{"compOn":true,"compThreshold":-20}}`. `track` is its name or id. `params` change only what they name, `clear: true` takes the effects it has off first, and the volume, fades and pitch stay the clips' own. A clip's sound goes through its own effects first, then the track's, and for a clip inside a compound clip also through those of the track the compound clip is on.

Use it when several clips are one voice or one song: a compressor then hears them as one recording and does not start afresh at every cut, one change sets them all, and an echo or reverb rings on past a clip's end. Settings for one clip alone stay on the clip. The snapshot shows a track's effects as `audioFx`; `Normalize loudness` measures a clip without them.

## Typing sound

A text that types itself (`animate: {in: "typewriter"}`, or keyframes on `typewriter`) gets a click for each letter with one op, also when the text is new in the same draft:

```json
{"op": "typing-sound", "match": {"agentId": "title"}, "volume": -4}
```

- It lays the sound the Animation tab's **Add typing sound** does: one clip from the first letter, or several where nothing is typed for 2 s or more. They go on the sound track `Typing` (`Typing 2` when something plays there at that time), or on the one you name (`"track": {"name": "SFX"}`). With `agent_id` they are named so, the second one `<agent_id>-2`.
- `volume` is in dB. Without it the loudest click is at about -10 dB.
- Call it again when the text or its animation changed: a sound that starts at the same moment is replaced and keeps its volume. When another text of the same name starts with it, only a sound with the same `agent_id` is. One that starts at another moment stays: delete it.
- The result has `elements` (the sound clips), `keys` (how many clicks) and `replaced`. A text of which nothing is typed fails the op.
- An editor makes the sound, so a draft with this op opens the project in one.

## Line up by sound

Two cameras, or a camera and a separate microphone, that recorded the same moment can be put in place by what they heard. In the editor the person selects the clips and picks **Line up by sound** in the clip menu. An agent does the same with one op:

`{op:"line-up", match:[<clip>, <clip>, …], move?}` takes 2 to 12 recordings of one scene: video clips and sounds from Media. The server compares the sound of their whole files (the first four hours of each) with ffmpeg, so a trimmed clip lines up too, and the op moves the clips to whole frames.

- **What stays.** The recording the main track starts with; else a locked one, else one on the main track, else the longest. The others are measured from it.
- **The result** has `stays` (the clip that stayed) and `clips:[{agentId|id, by, why?, trimmed?, drift?, confidence?}]`. `by` is how many seconds it moved. `confidence` (0 to 1) is how much of the sound both share agrees on the place. `drift` is how many seconds the two clocks run apart over the part they share: the clip is in place in the middle of it, so half of `drift` shows at each end. `trimmed` says the clip started before the timeline does, so its start was trimmed there.
- **`why`** names a clip that stayed: `weak` (its sound has no clear match), `no-sound`, `cut` (its pieces no longer lie as they were recorded: line up first, then cut), `speed` (it plays at another speed), `locked`, `outside` (it would end before the timeline starts), or `kept` (the person placed it, under `onConflict:"keep"`; `take:["start"]` moves it all the same). Never guess a place for a `weak` one: show it to the person.
- **`move:false`** only measures: nothing changes, and `by` says how far each clip is from its place.
- A clip with no room left on its track goes to a new track beside it. Captions and transitions follow their clips.
- To cut between the cameras of one moment, make a multicam clip of them: the op `multicam` lines them up the same way (see [Multicam clips](compounds.md#multicam-clips)).
- Very loud room echo can shift a result by up to a frame. Check a cut between cameras with `get_frames` when lips are in view.

## Ducking (music under voices)

Ducking is written as `volume` keyframes (dB) on the music element, so each step can be moved or deleted in the editor.

**In the editor:** Lower music under speech, in the Audio tab and the clip menu of an audio clip, writes these keyframes on that clip. Every other clip that plays sound under it is mixed alone, as the export plays it (a muted clip or track stays silent), except sounds from the library, other clips of the music's own file, and media whose stored words are an empty list (Get words found no speech); where each one speaks is found from its level with the automatic threshold, and the music goes 12 dB under its own volume there, with the same attack and release. The keyframes replace the clip's `volume` keyframes, in one Undo step. A clip whose file cannot be read is left out and named. The music is left as it is when it is locked, or when it or a clip heard under it changed meanwhile. Another music file from Media playing under it counts as speech.

1. **Ask for the keyframes:** `POST /api/agent/duck` with `{music:{duration, start?, baseDb?}, voices:[{path, start, trimStart?, duration}], amountDb?: -12, attack?: 0.15, release?: 0.5, thresholdDb?}`.
   - `voices[].path` is relative to `AGENT_FILES_ROOT`, for example a `retrieved/` section or a library file.
   - `start` values are timeline seconds.
   - The speech threshold is automatic unless `thresholdDb` is given.
2. **Read the result:** `{segments, keyframes:[{path:"volume", time, value}]}`. Times are relative to the music element.
3. **Apply them:** put the keyframes on the music element's `add` (or bundle element) as its `keyframes`.

Close sentences are joined, so the music stays down between them.

Without the editor: `bun apps/web/scripts/duck.ts --music-duration 30 [--music-start S] [--base dB] [--amount dB] --voice <path>[@start[+trimStart]][:duration] ...`.

## Voice isolation

`separate` splits a recording's voice from the rest of its sound (game, music, room) into two files that line up with it. Captions, word timings and ducking then work on clean speech, and the background can be turned down or left out.

- **Without a model:** bopcut compares every moment with the moments in which nobody speaks. The most similar ones say how loud each pitch of the music is there, and the rest is the voice. In a stereo recording with the voice in the middle, what comes from the sides is taken out first. There is nothing to install, nothing leaves the computer, and the two files add up to the original sound.
  - It needs a project's media whose words are stored (`get_words`), and about a second without speech in the range. A laugh or a shout without words stays with the voice.
  - It is less clean than a model: some music stays under the voice, and the voice can sound a little thin. Music that comes back works best, such as a loop under a talk. Music with singing, and music that is new while somebody speaks, stays more.
  - It takes about a tenth of the recording's length. The JSON says `by: "pauses"`.
- **With a model you install:** the parts come out cleaner. bopcut ships no separation model. Set `BOPENCUT_SEPARATE` to its command, for example in `apps/web/.env.local`; it is then used every time (`by: "command"`). The command is called as `<BOPENCUT_SEPARATE> --in IN.wav --voice VOICE.wav --background BACKGROUND.wav`. It must write both WAV files, each as long as the input (within 0.1 s). The setting is one executable path or a command line with quoted parts, as for `BOPENCUT_TTS`.
- **A wrapper:** most separation tools take other arguments, so a few lines adapt them. For example, around Demucs (adjust it to your install), saved as `separate.py` and set as `BOPENCUT_SEPARATE="python /path/to/separate.py"`. Check the licence of a model's weights as well as its code before you publish work made with it: Demucs's code is MIT, but its README says the licence of its pretrained models is unclear, since they were trained partly on MusDB, a dataset for research only.
  ```python
  import argparse, pathlib, shutil, subprocess, sys, tempfile
  parser = argparse.ArgumentParser()
  for name in ("--in", "--voice", "--background"): parser.add_argument(name, required=True)
  args = vars(parser.parse_args())
  with tempfile.TemporaryDirectory() as out:
      subprocess.run([sys.executable, "-m", "demucs", "--two-stems=vocals", "-o", out, args["in"]], check=True)
      stems = pathlib.Path(out, "htdemucs", pathlib.Path(args["in"]).stem)
      shutil.copy(stems / "vocals.wav", args["voice"])
      shutil.copy(stems / "no_vocals.wav", args["background"])
  ```
- **What it reads:** `bun run agent separate --name NAME --file PATH` reads a file under `AGENT_FILES_ROOT`. `--project-id ID --media NAME` reads a project's stored media (by name or ID) on the audio track chosen for it. `--start` and `--end` (source seconds) pick a range; the default is the whole file, at most 3 hours per run. A file under `AGENT_FILES_ROOT` has no stored words, so it needs the command. The server can be closed. ffmpeg cuts the range to a WAV first.
- **What it writes:** `AGENT_FILES_ROOT/separated/NAME.voice.wav` and `NAME.background.wav`. The JSON has `voice`, `background`, `source`, `start`, `end`, `duration` and `assets.voice` and `assets.background`, which go into draft `add` elements as they are.
- **In the editor:** right-clicking an audio clip, or a video clip with its own sound, offers **Separate voice**. Without a command the recording needs captions first. The server separates the range of stored media the clip plays into `separated/clip-<hash>.voice.wav` and `.background.wav` (the same range again replaces them). Both parts come into Media and go on new tracks right under the clip, lined up with it, with its speed, volume and fades, and the clip is muted. One Undo takes back the tracks and the mute; the parts stay in Media. Editing goes on meanwhile, and the notice can cancel the run. A clip trimmed, moved to other media or deleted meanwhile gets nothing on the timeline; its parts stay in Media.
- **Lining up:** second 0 of both files is `start` of the source. A clip that plays the source from `trimStart` T at timeline second S for D seconds: separate `--start T --end T+D` and add both parts at `start: S`. Or separate the whole file and add them with `trimStart: T`. Turn the original clip's sound down (`volume`), or the voice plays twice. For captions, get words on the voice part.
- **Safety:** an existing name is kept unless you pass `--replace`. A failed, cancelled or timed-out run (default 1800 s, `--timeout SECONDS`) leaves earlier files unchanged. A part of another length than the input fails the run, because it would not line up.

## Noise reduction

`denoise` takes steady noise (hiss, hum, fans, air conditioning, room tone) out of a recording, or a range of it, with FFmpeg's own `afftdn` filter: there is nothing to install, and the sound stays on the computer. It does not take out music, other voices or sudden sounds such as a door or a click; for music or game sound under a voice, see *Voice isolation*.

- **How it works:** ffmpeg cuts the range to a WAV. Its quietest half second (a quarter of the range when that is shorter), usually a pause between words, is the noise sample, as in Audacity's "Get noise profile" step: the filter learns the noise there, then takes it down across the whole range. A quiet part less than 12 dB under the range's loud parts is speech and not a pause, and digital silence holds no noise to learn; without a pause, the filter follows the noise as it goes, which takes less of it out. `--noise-start` and `--noise-end` (seconds from the range's start, at least 0.1 s apart) choose the sample instead.
- **Strength:** `--strength light`, `medium` (the default) or `strong` takes the noise down by up to 6, 12 or 20 dB. The voice keeps its level and tone, but strong can leave a thin or watery sound on a noisy recording: start at medium and listen.
- **`--strength ai`:** runs a voice noise reduction model you install instead of the filter. A trained model also takes out noise that changes (keyboard clicks, traffic, dishes, a fan that speeds up), but it keeps only voices: music and other sounds in the range go too. bopcut ships no model. Set `BOPENCUT_DENOISE_AI` to its command (for example in `apps/web/.env.local`), as for `BOPENCUT_SEPARATE`; without it, `ai` says what to set, and the editor does not offer it. The command is called as `<BOPENCUT_DENOISE_AI> --in IN.wav --out OUT.wav` and must write a WAV as long as the input (within 0.5 s), at any sample rate and channel count (ffmpeg turns it back into the range's). A model's sound can come out a little late: bopcut finds the delay, up to 0.4 s either way, by comparing the result with the range where the result (the voice) is loudest, cuts it off to the sample and reports it as `delay` (seconds, or null when the result did not match the range clearly enough to tell, and was kept as it is). `--noise-start` and `--noise-end` do not apply.
- **A wrapper:** for example around DeepFilterNet (`pip install deepfilternet`; its code and model weights are MIT or Apache-2.0, as its README says), saved as `denoise.py` and set as `BOPENCUT_DENOISE_AI="python /path/to/denoise.py"`. Its own delay compensation is on by default; bopcut lines the result up either way.
  ```python
  import argparse, pathlib, shutil, subprocess, tempfile
  parser = argparse.ArgumentParser()
  for name in ("--in", "--out"): parser.add_argument(name, required=True)
  args = vars(parser.parse_args())
  with tempfile.TemporaryDirectory() as out:
      subprocess.run(["deepFilter", "-o", out, args["in"]], check=True)
      shutil.copy(next(pathlib.Path(out).glob("*.wav")), args["out"])
  ```
- **What it reads:** `bun run agent denoise --name NAME --file PATH`, or `--project-id ID --media NAME`, with `--start` and `--end` as for `separate`, at most 3 hours per run.
- **What it writes:** `AGENT_FILES_ROOT/denoised/NAME.wav`, as long as the range and lined up with it to the sample (the filter's own delay, 25 ms in FFmpeg 9, is measured and cut off), with second 0 at `start` of the source. The JSON has `denoised`, `source`, `strength`, `start`, `end`, `duration`, `noise` (the sample's `start` and `end` in seconds of the range and its `level` in dBFS, or null when there was no pause) and `assets.denoised`, which goes into a draft `add` element as it is; with `ai`, `noise` is null and `delay` says how late the model's sound was. It lines up as the parts of *Voice isolation* do; turn the original clip's sound down, or both play.
- **In the editor:** right-clicking an audio clip, or a video clip with its own sound, offers **Reduce noise** with Light, Medium and Strong, and the Audio tab has the same three buttons; **AI (voice)** joins them when the server has `BOPENCUT_DENOISE_AI`. The server cleans the range of stored media the clip plays into `denoised/clip-<hash>-<strength>.wav` (the same range and strength again replaces it; another strength is a file of its own). The clean sound comes into Media and goes on a new track right under the clip, lined up with it, with its speed, volume, fades and audio effects, and the clip is muted. One Undo takes back the track and the mute; the file stays in Media. Editing goes on meanwhile, and the notice can cancel the run. A clip takes one such run at a time (Reduce noise, Separate voice or Cut out subject). A clip trimmed, moved to other media or deleted meanwhile gets nothing on the timeline.
- **Safety:** an existing name is kept unless you pass `--replace`. A failed, cancelled or timed-out run (default 1800 s, `--timeout SECONDS`) leaves earlier files unchanged. A result of another length than the range fails the run, because it would not line up.

## Words for recorded takes

When the server has a speech-to-text key, every take saved by the editor's voice-over recorder gets its words in the background, one take at a time, and they are stored with the take's media like the words of `voice`. With them, resizing a take snaps to word edges, a split inside a word warns, and `transcript-view`, `silence-plan` and the narration tools read the take.

- **Settings:** the key and the language can be set in the **Speech-to-text** card of the home page's Setup tab: the key is saved in the data folder (`BOPENCUT_DATA/speech-to-text.key`, readable by its owner only where the system allows), is never shown again (only its last 4 characters), and **Test** asks the service whether it takes the key (no audio). The key may be of Groq, OpenRouter or Google: how it starts says whose it is (`sk-or-` is OpenRouter, `AIza` or `AQ.` Google, anything else Groq), and the sound goes to that service. A key or language chosen there comes before the server settings in `apps/web/.env.local`: `GROQ_API_KEY`, or `BOPENCUT_GROQ_KEY_FILE` with the path of a file that holds the key, and `BOPENCUT_WORDS_LANGUAGE` (for example `id`), which fixes the language; unset, the service detects it. `GET /api/agent/accounts` reports `speech: {key, service, hint, language, languageSource}` (`key` is where it comes from: `accounts`, `env` or `none`; `service` is `groq`, `openrouter`, `google` or null); `POST` takes `{speechKey}` (null removes it) and `{wordsLanguage}` (null: detect), and `POST /api/agent/accounts/test-speech` tests the key in use. `BOPENCUT_WORDS_MODEL` defaults to Whisper large v3 (`gemini-3.5-transcribe` with a Google key). `BOPENCUT_WORDS_ENDPOINT` sends the sound to another service with an OpenAI-style transcription endpoint instead. One on this computer (`localhost`, `127.x.x.x` or `[::1]`) needs no key, and the sound does not leave the computer: for example a faster-whisper server, with `BOPENCUT_WORDS_ENDPOINT=http://127.0.0.1:8000/v1/audio/transcriptions` and `BOPENCUT_WORDS_MODEL` set to the name the server gives its model. It has to answer `verbose_json` with word times. The key never reaches the browser. The take's audio, as mono 16 kHz MP3, is sent to that service.
- **Prompt:** the project's glossary terms first (up to 300 characters), then the script lines that the take's name covers (`Voice 3 · A03–A05`, plus the next line), or the start of the script, so names and terms come out spelled as written. Google takes no prompt: it gets the glossary terms as its vocabulary.
- **Glossary:** names, game terms and slang spellings for a project, in `AGENT_WORKSPACE/glossary/<projectId>.txt`, one entry per line (`#` starts a note). A plain line of terms (`Budi, GTA VI, gokil`) only goes into the prompt. A fix (`budi, bu di -> Budi`; `→` works too) also replaces what is heard on the left, compared without case and the punctuation around words, with the right side, keeping that punctuation: in words got from now on (the answer's `fixed` counts the words that changed; joined or split words share the time of the ones replaced) and in captions made with the Captions panel's **Make captions** (the in-browser model has no prompt, so only fixes apply there). Words already stored are not changed. Text already on the timeline is changed only when the person presses **Fix captions on the timeline** under the glossary: every unlocked text clip of the open scene that a fix matches, as one Undo step, keeping the timings of the words that stay (a replaced phrase gets the time of the words it replaces; spaces and line breaks stay). The person edits it under **Glossary** in the Captions panel, which reads it only when opened; write the file, or `set_glossary` over MCP. `GET /api/agent/glossary?projectId=` answers `{text, terms, fixes, keywords, problems}`; `POST` with the text saves it (at most 32 KB, empty removes it). Put a name here when the person corrects its spelling twice. Keep common words out of fixes: a fix applies everywhere, so `bunga -> Bunga` (a name) would also capitalize the ordinary word. A `*` in front of a term (`*gokil`) or of a fix's right side (`bu di -> *Budi`) also makes it an emphasis word: captions made with **Make captions** or imported from a file highlight it wherever it is said (compared like fixes, longest one first; a caption without word times gets even ones, after it is linked to its speaker), and **Fix captions on the timeline** highlights it in captions already there, leaving highlights already set. A `*` anywhere else (on what is heard, after or inside a word) leaves the line out with a reason, so `*gokil, bu di -> Budi` is refused rather than read as a fix of the heard word gokil. The answer's `keywords` counts the emphasis words.
- **Long recordings:** the service takes about an hour per request (Google 15 minutes: over 14 minutes it gets 10-minute parts). A recording over 55 minutes (its stored length) is sent in 40-minute parts, one after another. Each part reaches 5 s past its cuts, and a cut falls in the longest pause within those 5 s, so a word at a cut is heard whole; each word is kept from the part its middle falls in, at its time in the whole recording. A 3-hour stream is five requests, which a free plan's hourly audio limit may not allow at once: the service's answer (429, with the wait it names) is then reported. The answer has `parts`. The request may take up to 3 minutes per part.
- **Made-up words:** recognisers make up words on silence ("Terima kasih." at the end of a quiet take). A word that lies inside a pause, at least 0.5 s from the voice on both sides, is left out, and the answer counts it in `dropped`. A word nearer the voice stays, since its time can be a little off. Over music or noise there is no pause to show it, so the service's own judgement is used too: a word in a segment it rates as likely without speech (`no_speech_prob` above 0.6) and whose words it is unsure of (`avg_logprob` below -1), the test Whisper skips segments by, is left out and counted in `dropped` as well. A quiet voice the service is sure of stays.
- **Word edges:** the recogniser often stretches a word over the pause after it. Pauses found by ffmpeg in the same pass (quieter than -40 dB for 0.18 s) move such ends back to where the voice stops, and early starts forward to where it starts again.
- **API:** `GET /api/agent/words` answers `{available}`. `POST /api/agent/words` with `{projectId, mediaId, name?}` answers `{words, model, parts?, fixed?, dropped?}` for that stored media, in seconds of its source file, or `{error}` (409 without a key, 404 for media that is not stored). It does not store the words; the editor stores them for the take's project.
- **Captions with the service:** with a key set up, the Captions panel's **Recognizer** is the speech-to-text service by default (the model in the browser stays a choice), with its own language list ("As chosen in Setup", Indonesian, …). **Make captions** mixes the timeline's sound as before, sends it as 16 kHz mono WAV to `POST /api/agent/words/timeline?projectId=&language=` (at most 512 MB, about 4 hours; `language` replaces the Setup one for that request; the file is removed when the answer is sent), and gets words in timeline seconds through the same steps as a take: glossary prompt and fixes, made-up words left out, edges moved to pauses, long sound sent in parts. Captions hold up to 3 words, a new one starts after a pause over 0.6 s or a sentence's end, and each keeps its words' own times (word-by-word styles use them, not even spacing). Without the service, takes named after lines of the script get their captions from it (**Recognizer: The script**, see [a new voice for a finished edit](#a-new-voice-for-a-finished-edit)); other clips without words, such as music, are passed over then, and a note under the button names them.
- **Captions from stored words:** when every clip heard on the open timeline has stored words, **Make captions** builds the captions from those words and reads or sends no sound. The panel says so under the button. A stored empty list counts as "no speech"; library sounds are passed over. Each word is placed in timeline seconds through its clip's trim and speed, the glossary's fixes apply, and the captions are grouped as with the service. If one clip heard has no stored words, or its media is missing, the timeline's sound is listened to as before.
- **Measuring:** `bun apps/web/scripts/words-bench.ts <folder> [--errors]` compares heard words with hand-checked ones, clip by clip. The folder holds `<name>.words.json` (stored words or an answer of this endpoint) and `<name>.ref.json` (`[{text, start, end}]` checked by hand) or `<name>.ref.txt` (a plain transcript: no times). It prints each clip's word error rate (substituted, missed and added words over the reference's words, ignoring case and punctuation), and for the words heard right, the median and 90th-percentile distance between their starts and ends and the reference's, in seconds. `--errors` lists each difference. Keep benchmark clips a few minutes long, and keep the folder out of the repository.

## A new voice for a finished edit

A video is often timed to a temporary voice, or to an earlier take, and then read again. `replace-voice` puts the new recording in, and everything timed to the old words goes to the same words of the new ones, in one Undo step:

```json
{"op": "replace-voice", "match": "voice", "media": ["<media id of the new recording>"]}
```

- **`match`:** the old voice: a sound clip, or a list of them, by agentId, id or a match. They need words with their times. With no old voice on the timeline, name the captions that show its words instead. So an edit made before there is a voice is planned with one caption per script line, over the time the line gets: `caption: {text}` is enough, its words are spread evenly. Once they follow the voice, [`words-per-caption`](captions.md#native-styled-captions) makes the whole lines into short captions.
- **`media`:** the new recordings in the order they are said, one for everything or one per line, each a media id or an add's `asset` (`{path, type, name, words}`). Their first word is said when the old voice's first was. The pauses between recordings are the old voice's, and so is a pause of 1 s or more that was left open on purpose: a recording read in one go is cut there. The new clips take the old ones' place, name, volume and effects, but not a mute: on a muted track they get a track of their own.
- **`to`** instead of `media`: clips of the new voice that are on the timeline already. They stay where they are; ones that lie wholly before or after the old voice are brought to it, as they are to each other. The old voice is removed, unless `match` names captions. With `trim: true`, takes as they were recorded are laid out like `media`, in their order, as the editor's menu does it: without the silence around their words, so the video does not start with one.
- **`keep`:** clips that stay where they are, such as a logo or a clip the person timed to the music.

What follows the words, also inside a compound clip that is used once:

- **Clips:** each edge goes to its word, on whole frames, and clips that touch go on touching. What was close to a word stays as close to it; only the middle of a pause gets longer or shorter. After the voice, everything moves by as much as the voice got longer. Footage with too little left plays slower. Sound effects up to 2 s, and sounds that play to the end of their file, keep their length.
- **Keyframes:** a movement (a wind-up, a hit and the swing after it, up to 2 s) keeps its own pace and goes with its word; the still stretches between movements give. Longer movements, and a clip that moves nearly all the time (a whole 3D scene), stretch evenly, at most 0.12 s from their words, so nothing stops dead where the new voice takes longer. Keyframes on footage, or of a clip on a point of it, stay with the footage.
- **Captions:** they show the new words at their times. A word both voices say keeps how the caption writes it and its emphasis. A caption whose words are not said any more goes.
- **Notes** go to their moment, and transitions with their clips.

The result has `voice` (the new clips), `seconds` (the voice before and after), `moved`, `keyframes` and `captions`, and only when there is something to look at:

| Field | What to do |
|---|---|
| `changed` | `[{at, was, now}]`: passages the two voices do not say alike. What lies there was spread evenly: look at those moments. `moreChanged` counts those left out. |
| `captionsReworded`, `captionsGone` | How many captions say something else now, and the texts of those that went. |
| `shortened` | Clips left with under 60% of their length: their words are said much faster, or not at all. |
| `slowed` | `[{clip, speed}]`: footage that plays slower to last until its word. |
| `ranOut` | Clips that end early, as there is no more of them: put something in the gap, or a longer sound. |
| `shared` | Compound clips used in several places: what is inside was left as it was. |

It fails, and changes nothing, when fewer than half of the old words are in the new voice, when a recording has no words, or when a locked clip would have to change (name it in `keep`, or ask the person). The person's own clips follow like the rest. The person has the same in the editor: **Sound > Use as new voice** in the menu of the new clips, also offered once every line of the script is recorded. To see what each line would do first, use [`narration-plan`](cli.md#agent-cli), which reads one old clip against one recording and changes nothing.

**Without a speech-to-text service** (or when it failed on a take): a take recorded from the Script panel is named after its lines (`Voice 2 · A01`, `Voice 3 · A01–A03`). Without words of its own it gets them from the script, spread over the parts of the recording with sound: a line starts and ends where its sound does, and the words inside it are about 0.1 s off. The result then has `guessedWords` (how many recordings), and captions made from them are marked approximate. If you can hear the recording yourself, give its words with a `words` op first.

## Voice-over cuts stay extendable

A cut that lands too close to a breath, a syllable, or a pause should open again when the editor drags the clip's edge. That works only if the clip plays the whole recording.

- **One clip per kept span, on the whole take.** When you cut a recording into lines, pick takes, or drop outtakes, add one draft `add` element per kept span. Its `asset` is the full recording (or `mediaId`, once it is in the project), `trimStart` is where the span starts in that recording, `duration` is the span's length, and `start` is its place on the timeline. Never write a span to a new file (ffmpeg `atrim`, a rendered line), and never write `project.json` yourself. The editor keeps the rest of the recording behind each clip (`trimStart` before it, `trimEnd` after it), so its left and right handles open up to the recording's ends.
- **A line made from several takes** is several clips side by side, each on the recording it comes from. Spans from different files are fine; give each span its own `asset`. Where two spans meet, one bounds the other: shortening one makes room to open the other.
- **Crossfades and loudness go on the clips.** Use `params.fadeIn`/`fadeOut` (see *Audio fades*) or `volume` keyframes at the seams, and `params.volume` (dB) per clip for loudness, not a rendered crossfade or normalised file. Processing that has to be rendered, such as noise reduction (`denoise` without `--start` and `--end`, see *Noise reduction*), goes into one processed copy of the whole recording, with the same length and timing as the raw one, so the same `trimStart` values still apply.
- **Clips that are already files of their own** stay as they are and keep playing. To make one extendable, you need the original recording and a reliable map from the clip to its span in it. With both, a draft `replace` with that recording as `asset` and the span's `trimStart` keeps the clip's place and length.

## Cuts that never chop a word

A media file can carry its spoken words (from a transcript), in seconds of the file: `[{text, start, end}, ...]` (at most 100,000 words of up to 200 characters).
- Give them with the asset (`asset: {path, type, name, words:[...]}`; for a file used several times, words on any reference count) or attach them to project media with the draft op `{op:"words", mediaId, words}`. Words are stored with the media before the timeline changes and put back if the draft does not apply (words that cannot be put back are listed in `cleanup.failed` as `words:<mediaId>`, and `rolledBack` is false); Undo does not remove them (they describe the file). Later ops of the same draft already use them, also the words of a file the draft imports. A `words` op for media that is not in the project fails the draft.
- `cut:"words"` on a top-level `add` element or a `set` op moves a start that falls inside a word back to the word's start, and an end inside a word on to its end, so the whole word plays. The clip is placed as usual first (defaults included), and keeps its place on the timeline. A cut that moves out of one word into an overlapping one moves on until it is out of all. Its duration becomes whole frames, rounded up unless that reaches into the next word or past the end of the file, then down if the word still plays to within 20 ms, else left exact. It works on video and audio clips whose media have words, also retimed ones (a clip at 2× plays twice its duration of source). A snapped end that would run into the next clip on the track fails the op (ripple does not push clips): make room first. `cut` inside a compound or a `replace` is refused. With `basedOn`, a `cut:"words"` set counts as touching `trimStart` and `duration`.
- **Put a clip where words are said:** `when` instead of `start`, on a top-level `add` element or a `template` op, starts it as these words are said on the timeline, as the ops before it left it: `{op:"add", track:{name:"SFX", type:"audio"}, element:{agent_id:"boom", name:"Boom", when:"pressed it again", asset:{sfx:"vine boom", type:"audio", name:"Boom"}}}`. Without a `duration` it lasts as long as the words, a second at least; a sound or a video keeps its own length. The words are matched as they were heard, a third of them may differ, and the result has `said: {from, to}`. Words said more than once take the first place, with a warning that names the next.
- **Cut at a named word:** `startAtWord` and `endAfterWord` on a top-level `add` element or a `set` op start the clip where that word starts and end it where that word ends, in whole frames that never cut a word (same rounding as above). A word is `"punchline"` or `{text:"punchline", occurrence:2}`: matched on its text, case and punctuation around it aside (`Nggak?` = `nggak,`; inside a word it counts, so `3,5` is not `35`), counting from the clip's start (the end word from the new start). Example: `{op:"set", match:{agentId:"clip-3"}, endAfterWord:"punchline"}`. On a `set` they replace `trimStart`, `duration` and `cut`; on an `add`, `startAtWord` replaces `trimStart` and `endAfterWord` replaces `duration` (omit them). The result names the words used (`startWord`, `endWord`). A word that is not found, or that runs past the end of the media, fails the op and says so, and so does an added clip that would then overlap another one. To move a cut that is there already to a word, and keep the length of the video, use [`roll`, `slip` or `slide`](visuals.md#fine-trims-roll-slip-and-slide).
- **Cut a range out:** `{op:"cut", start, end}` (root timeline seconds, put on whole frames: the start rounds up and the end down, so what stays on either side is not cut into; the result gives the `start` and `end` used) removes what plays in [start, end) on every track of the root timeline (video, audio, captions, graphics) and moves everything after it up by `end - start`, so the timeline stays gapless. A clip across a boundary is split there like the editor's split (fade-in kept on the part before, fade-out on the part after); a clip that starts inside the range and goes on keeps its id, and a clip across the whole range keeps its id on the part before, while the part after gets its own agentId (`<agentId>~after`, or `~after2`, `~after3`, … when that one is taken, as when one clip is cut several times). The parts keep the clip's name. Notes after the range move up; notes inside it move to the cut, one frame apart; a note's span follows the timeline. The result has `removed`, `trimmed`, `shifted` (counts) and `kept` (addresses of the trimmed parts that stay, with `cutWarnings` for those whose new cut falls inside a word). With `basedOn`, a clip the user changed in any way since the snapshot is never cut away or trimmed, and one the user moved is not moved. A range shorter than a frame fails. Compound clip contents are not cut (the compound clip on the root is, as one clip). To keep speech whole, take `start`/`end` from the media's words. People do the same cut in the editor: I and O mark In and Out at the playhead (the ruler's right-click menu marks where it was opened), the ruler shows the marked range, and Shift+Delete (or the menu's **Cut marked range**) cuts it out of every track of the open timeline, notes included, as one Undo step; Alt+X clears the marks.
- Every op result lists `cutWarnings:[{elementId, edge:"start"|"end", at, word}]` for a cut it made or moved on a video or audio clip that falls inside a word (`at` in source seconds). A cut inside a word that its clip already had before the op is not listed again: the untouched start of a clip a `cut` trimmed at its end, the far end of the part a `cut` split off, a clip it only moved. A `freeze` lists the cuts it makes on both sides of the still. The snapshot lists them all. The sync snapshot lists `cutWarnings:[{edge, at, word}]` on each such clip (no `elementId`: it is the clip's), also for cuts the user made.
- A cut within 20 ms of a word's edge does not count (word timings are not that exact).
- In the editor, resizing a clip whose media have words also snaps its edge to word edges (starts on the left, ends on the right), placed at whole frames from the edge (where a resize can land) and rounded outwards, so the snapped edge never lands inside the word; a mark that would land inside another word is left out.
