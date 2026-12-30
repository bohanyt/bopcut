# A video from its script

One message that makes a whole narrated video: it takes the recording of the narrator, the script, and what is seen on which word. It finds the lines in the recording, cuts them out, lays the pictures on their words, lets real clips play with their own sound between the lines, writes the captions, brings everything to one loudness and puts music under it. Nobody counts a second.

```json
{"do":"story.make","name":"The heist","voice":"vo.wav","music":"calm.mp3","parts":[
  {"say":"They planned it for weeks. But one of them talked.","show":["map.png",{"text":"WEEKS","when":"weeks"},{"file":"phone.mp4","when":"But one"}]},
  {"clip":"meeting.mp4","from":52.3,"to":55,"said":[{"who":"Ann","says":"we go tonight"}]},
  {"say":"Nobody came.","show":{"need":"an empty street"}}]}
```

| Message | Fields | Does |
|---|---|---|
| `story.make` | `parts`; `voice`, `music`, `name`, `start`, `captions`, `style`, `count`, `colors`, `level`, `pauses` | A narrated video, or the one of that `name` made anew |

A file is named by its id, or by its name with or without the ending.

- `parts`: what happens, in order. A part is one of two:
  - `say`, a line of the narrator as it is spoken. `show` is what is seen: a file, or a list. The first one comes with the line, each other with the words in `when`, in any order. Those without a `when` share the time between those that have one, and each comes where a word begins. Two pictures on the same word are refused. Instead of a `file` one can be a `text` over the picture (`duration`, `style` as a name or as settings, `color`, and `size`, as large as this at most: what does not fit into the frame is made smaller, and the answer says so) or a `need`: a picture that nobody has yet. A plain card with those words stands there, `check` and `export.check` say that it is still wanted, and it goes when the script names a file. `from` is where a video begins, `to` where the wanted piece ends (it goes on in its file when that is far too short); a `clip` in place of the `file` means the same. `whole` shows all of the picture instead of filling the frame, `area` is the box that has to stay in the frame. `voice` is the recording of this line, when it has one of its own. Where the voice is a video, who speaks is seen in time with it wherever the line shows nothing else, and where `show` names that file without a `from`.
  - `clip`, a video that plays `from` one second `to` another with its own sound, while narrator and music wait. `said` is what is heard there and by whom, `[{"who","says"}]`: for the colors of the captions, and for words that nobody wrote down. `whole` and `area` as above.
- `voice`: the recording with the narrator. The lines can be in it with anything between them: pauses, slips, other takes. Of two takes that are as good the later one is taken. When that one begins later in the line, the words before it come from the first take. The answer names the words nobody says.
- `music`: a file, or `{"file","from","louder","volume","on"}`: `louder` is dB more or less than the loudness it is brought to, as -6 for quieter; `volume` is the gain itself, as in `sound.set`, and nobody measures it; with `on` it plays under the real clips too. Without it the answer says where it stops.
- `name`: which story. A project can have several; without a name it is `story`.
- `start`: where it begins. Without it a new one comes after what is on the timeline, and one that is there stays.
- `captions`: `false` for none. `count` as in `text.caption`, and `style`, the name of one or settings, as `{"size":4,"y":440}`. `colors`: `{"Ann":"#7ec8e3"}`; who has none gets one, the narrator keeps that of the style.
- `pauses`: how long a silence inside a line may be, in seconds. A longer one is cut short, down to about 0.4 s of it, or to less when this is less. Without it a line keeps the pauses it was spoken with; between two lines there is never a long one.
- `level`: `false` leaves everything as loud as it was recorded.

The words have to be there first: `text.hear` while the editor is open, `media.words` from who heard them, or `sound.speak`, which gives its files their words. A recording that is the `voice` of one part alone needs none.

## What it does

- **Finding.** The whole script is laid over the whole recording, word by word, so that a line that is said twice, or a word that was heard wrongly, does not throw off the rest. A line is found when 60 % of its words were heard. One that is not is looked for by itself, for a script in another order than the recording. A slip inside a line, two words or more, is cut out.
- **Times.** A line begins 0.12 s before its first word and ends 0.25 s after its last one, or where the next word begins. A real clip that would cut a word moves its end off it, 0.8 s at most, and says so.
- **Pictures** stay until the next one or a real clip. A video that is also on the next line, without a `from`, goes on there. A video that is too short plays slower, down to 60 %; one shorter than that is refused, with the seconds that are missing. Videos under the narrator are silent.
- **Loudness.** Narrator and real clips go to -16 LUFS, a recording of the narrator with one volume for all its lines. Music goes to -32, stops for a real clip, and goes on where it was. The message answers `needs` once, with a small project of the sounds it asks about, because they are not on the timeline yet; the server listens and sends it again. Where nobody can listen, everything plays as it was recorded and the answer says so.
- **All mistakes at once.** Whatever is wrong is told in one answer, each with its part and what to send instead, and then nothing is placed.

The answer has `start`, `end`, `parts` (`[[from,to]]`, a pair for each), and where there is something to tell `missing` (the places of `need`), `nothingSeen` (where the frame is empty), `kept` (clips a person changed), `takenAway` and `note`.

## Sent again

Every clip keeps in its settings which story it is of (`story.of`), what of it (`story.key`), its id (`story.id`), when it began by the script (`story.at`), what the story set on it (`story.set`: a short number for each setting with its value), the picture that is wanted in its place (`story.need`), the words of a real clip whose times are a guess (`story.guess`) and, for a caption's owner, what was said (`story.said`). `Project.data["story.NAME"]` has the start and the list of keys. So the message sent again, with changes, changes its own clips:

- A thing is found by what it is (the words of the line, the file), not by its number: a part put in before it only moves it.
- What a person set on a clip stays (`human_fields`): each setting by itself. So does what an agent or anything else set since: a value that is no longer what the story set last is left alone, and the clip is named in `kept`. In a frame of another size only a person's marks count, since every place changed with it.
- One that was moved stays as far from its place as it was. Where several went the same way without a person's mark, something before them became longer or shorter, and they go back to the times of the script.
- What a person cut into pieces stays cut, and the pieces go where the line goes now.
- What a person took off the timeline stays away. A part whose voice is gone keeps the time its words have, so that its pictures stay where they are; one that is gone with its pictures has none. `"over":true` makes everything as the script has it.
- What is locked is not touched. What others hung on a clip (captions, transitions, what follows it) goes with it.
- What the script has no more goes. Clips of nobody's story are never touched.

## Held by

| What | Test |
|---|---|
| The lines, pictures on words, a real clip between, music that stops | `make_tests` "a whole story from one message" |
| Silences inside a line, the same video on two lines | `make_tests` "a long silence", "the same video on the next line" |
| Loudness, and where nobody can measure | `make_tests` "what has to be heard first", "one loudness" |
| A video that is too short, words that a clip would cut | `make_tests` "a short video plays slower", "a real clip does not cut a word" |
| Mistakes, all at once | `make_tests` "everything wrong is told at once, and nothing is placed" |
| Takes, slips, words heard wrongly, another order | `find_tests` |
| Music that is quieter or goes on, the size and color of a text | `make_tests` "quieter music", "a text in a color" |
| A text too large, the card of a wanted picture, a piece of a video, words at a guess | `make_tests` "a text that is too large", "the card of", "a piece of a video", "words that nobody heard" |
| Pictures without a word, words in another order | `make_tests` "pictures that nobody gave a word", "in another order" |
| The card of a picture that is wanted | `make_tests` "a picture that is still wanted", `export/check_tests` |
| Sent again | `again_tests` |
| The sample of the guide | `guide_tests` |
| The recipe `script`, with the server | `server/tests/short-guide.test.mjs` |
