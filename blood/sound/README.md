# How clips and tracks sound

The rules and the settings of sound. Playing and measuring it is JavaScript: it reads the settings here from the project (`picture` hands them on with every sound), and it sends what it measured with a message.

Every message is one step. Times are seconds, loudness is decibels. `"clip"` names one clip, `"clips"` several or `"all"`. Locked clips stay and are named in the answer. A person's interface sends `"by":"person"`: without it a message comes from an AI, which leaves alone what a person set unless it says `"over":true`.

| Message | Fields | Does |
|---|---|---|
| `sound.kinds` | `effect` | The effects with their styles, a line each. With `effect`: its settings, their limits and what they are when not sent |
| `sound.read` | `clip`, `clips` | How clips sound, a line each. One clip: its effects with their settings |
| `sound.set` | clips; any of `volume`, `louder`, `fadeIn`, `fadeOut`, `pitch`, `muted` | Volume from -60 to 20 dB. `louder` moves the volume and its keys alike |
| `sound.mute` | clips or `track`; `on` | Silent, or with `"on":false` heard again |
| `sound.effect` | clips or `track`; `effect`; `style`, settings, `on`, `remove` | Adds an effect, changes it, switches it off, takes it out |
| `sound.order` | clips or `track`; `order` | The order of the effects, first to last |
| `sound.clear` | clips or `track` | No effects |
| `sound.copy` | `from`; clips | The effects of one clip for others, or for the rest of its track |
| `sound.clean` | clips; `measured`, `try`, `once` | Gate, equalizer, compressor and de-esser for a voice, and its loudness, in one step |
| `sound.normalize` | `measured`; clips, `to`, `once` | One loudness for several clips: `"voice"` (-16 LUFS, the usual), `"music"` (-14) or a number |
| `sound.duck` | clips; `speech`, `amount`, `attack`, `release`, `off` | Music down while somebody speaks: at the times in `speech`, or at the words of the captions |
| `sound.beats` | `clip`; `at`, `bar`, `hidden`, `off` | Keeps the beats of a song; without them it says when they are |
| `sound.cut_to_beats` | `clips`, `every`, `ripple` | Clips one after another, each until a beat |
| `sound.snap` | `at`; `to`, `reach`, `clip` | The nearest beat, word, clip end or note |
| `sound.apart`, `sound.together` | clips | The sound of a video as a clip of its own, and back |
| `sound.recording` | `clip` or `media`; `number` | Which audio track of a recording plays, in all its clips |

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
| `audioChain` | The effects in their order: `gate`, `eq`, `comp`, `sat`, `deess`, `fx`, `rev`, `limit`, with commas |
| `gate…`, `eq…`, `comp…`, `sat…`, `deess…`, `audioEffect…`, `rev…`, `limit…` | Their settings: `kinds.blood` has every key |
| `sound.beats` | `{"at":[seconds of the file],"bar":0}`: `bar` is the first beat that begins a bar |
| `sound.track` | Which audio track of the recording plays, from 1. Left out for the first, 0 |

A track has the same settings of effects in its `audioFx`.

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
| Clean voice | "a clean voice gets four effects…" |
| Music under a voice | "music goes down before a voice…", "ducking listens to the captions…" |
| Beats stay on the music; kept, hidden, forgotten | `beats_tests`: "beats stay on the music…", "beats are kept with the song…" |
| Cut on the beats | the six tests from "clips play one after another…" to "sound that was taken out…" |
| Snap to words (#2265) | "a time snaps to the nearest beat or word" |
| Sound apart from its picture | `volume_tests`: "the sound of a video apart from it…" |
| Several audio tracks of a recording | "every clip of a recording plays the audio track…" |
| What a person set, locked clips | `effects_tests`: "a locked clip stays…" |

Not here, with the reason:

| Behaviour | Why |
|---|---|
| Sounds nobody hears (#2277) | It is measured from the sound itself. What comes of it is `sound.set` with `volume` or `louder` |
| Typing sound (#2268, #2278) | The clicks are a file that JavaScript makes, and the letters come from the typewriter of a text: it needs the packages for text and media |
| Captions leave music out (#2266), captions only where somebody speaks (#2272) | What the recognizer is given, and what it says: captions |
