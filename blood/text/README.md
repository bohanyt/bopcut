# Text and captions

Texts, their look, captions from the words of a recording, subtitle files and templates. One message each, short enough for a small model: times in seconds, clips by their id, and a refusal in one line that says what to send instead. `guides.txt` is what an agent reads about it.

```json
{"do":"text.caption","clip":"take","style":"Bold","words":[{"text":"Hello","start":0.5,"end":0.8},{"text":"there.","start":0.8,"end":1.2}]}
{"do":"text.fix","heard":"their","written":"there"}
{"do":"text.style","style":"Box","spoken":"#ffd60a"}
{"do":"text.title","text":"WAIT FOR IT","start":0,"duration":2}
```

## The messages

| Message | Fields | Does |
|---|---|---|
| `text.add` | `text`, `start`, `duration` (3), `id`, `track`, `style`, a look | Puts a text in. Without a size it gets one that fits the frame. `"lines"` is the most lines it takes: longer words get smaller, down to half |
| `text.add`, `text.title` | `text`: a list, `start`: a list or one time, `stack` | With `"stack":true` the texts stand under each other as one block, in the middle or around `y`, one number for all; with `"stack":"bottom"` or `"top"` in that half of the frame. `size` and `color` may be lists. Without `size` all have that of `"style":{"size"}`, or the first is the largest (11, or as in the named style) and the others 0.6 of it, and all get smaller when they fill more than 0.7 of the height. For the package it is one message for each text, with `"stack":{"texts","sizes","n","half"}` |
| `text.title` | the same | The same in the style Title, high in the frame |
| `text.ticker` | `text`, `start`, `duration`, `id`, `track`, `speed` (1), `y`, a look | One line of words that runs from right to left near the bottom, as below the news, at about 11 letters a second, with words from the first frame on: they come again and again across the whole frame, without a gap, and the text has them once (`ticker.at` is how far they have run). As long as the main track when nobody says how long |
| `text.style` | `clip` or `track`, `style`, a look | A look for one text, a track, or all captions. A style with a name replaces the old look; size and place stay unless they are named |
| `text.styles` | | The names there are, the one chosen for what comes, the one for `captions`, what was taken away (`gone`), and the `fonts` that are here |
| `text.save` | `clip`, `name`, `default` | Keeps the look of a text under a name, for every project. `default` chooses it for new texts and captions. One that was made larger by its corners is kept in the size it is seen in, and saved in the tab it is worn at once |
| `text.forget` | `name` | Takes a style away: a saved one, or one of the six there always are |
| `text.bring_back` | `name` | Brings one back that was taken away, without a name the last one |
| `text.caption` | `words`, or a list for each file; `clip`, `media` or `timeline`; `count` (3), `said`, `style`, `track`, `fillers`, `replace`, `names`, a look | Captions a recording. `said` is `[[from, to], …]`: only the words in these times, for one of several people in a file |
| `text.hear` | `clips`, or `file` with `from` and `to`; `language`, `without`, `again` | Which seconds of which files still have to be heard: `"hear":[{"media","name","from","until"}]`. With `"needs":["heard"]` the engine in the page hears them, or the server by a service the person gave a key for. `without` names files not to listen to |
| `text.names` | `names`: `["Dewi Lestari","Bali"]` | How names and special words are written in every caption made from now on. The list takes the place of the old one |
| `text.speech`, `text.heard` | see "Captions from speech" | For that engine, not for agents |
| `text.count` | `count`, `clip`, `track` | Shares the words out again, at most so many in a caption |
| `text.list` | `clip`, `track`, `from`, `to` | A line for each text: `cap-1 0.5-1.5: Hello there.`, words that matter in stars |
| `text.fix` | `heard` and `written`, or `fixes`: `[["their","there"]]` | Writes a word another way wherever it was heard |
| `text.fix` | `clip`, `text`, `words` | Other words for one text. Words that stay keep their times, and a caption with a word whose time is a guess says so (`approximate`) |
| `text.fix` | `clip`, `word`, `text`, `was` | Another word for the one with that number. It takes its time; an empty `text` takes it out. With `was`, only if that is still the word |
| `text.review` | `clip`, `track`; `all` | The words of captions the model was unsure of, by clip and number. `all` is for the page: every word as `[number, text, start, end, 0 or 1]` in seconds of the timeline |
| `text.mark` | `words`, `on`, `color`, `size`, `clip`, `track` | Words that matter, with their own color and size |
| `text.split` | `clip`, `word` or `at` | Two captions. The second starts with that word (2 is the second) |
| `text.merge` | `clip` | One caption of this one and the next |
| `text.fillers` | `cut`, `clip`, `track` | Takes "eh" and "umm" out of the captions; with `cut` out of the recording too |
| `text.subtitles` | `as` (`srt`, `vtt`), `from`, `to` | The captions as a file, after the first line of the answer |
| `text.import` | the file as `text` or after the first line of the message; `start`, `track`, `style`, a look | A `.srt` or `.vtt` file as captions |
| `text.templates` | `group` | The templates and their fields |
| `text.template` | `template`, `start`, `duration`, `id`, `track`, `x`, `y`, fields | Places one, filled in. `x` and `y`: where its title stands, from the middle |
| `text.save_template` | `clips` or `clip`, `name`, `group`, `fields`, `id`, `media` | Keeps clips, or what is in a compound clip, as a template for every project. No step |
| `text.template_choices` | `clips` or `clip`, `lang`, `media` | For the window that saves one: the texts, pictures and colors that can change, which are ticked, and what each writes |
| `text.read_template` | `template_file` | For a template that comes as a file: what of it is kept, written anew. No step |
| `text.forget_template` | `template` | Takes one of the person's own away. One of a pack stays |
| `text.fields` | `clip` | What a template says now |
| `text.panel`, `text.press`, `text.typed` | see `contracts/features.md`, "A panel" | The Text tab. For the page, not for agents |
| `text.fill` | `clip`, fields, `duration`, `fit` | Fills it in, makes it longer or shorter, lays it out again for another frame |

Every message may name a `scene`. `"over":true` changes what a person set, `"person":true` makes the step a person's.

**A look** is any of `font`, `size`, `color`, `align`, `bold`, `italic`, `underline`, `strike` (a line through it, as for an old price), `case`, `lineHeight`, `spacing`, `background`, `box`, `radius`, `outline`, `outlineWidth`, `glow`, `shadow`, `x`, `y`, `opacity`, `in`, `out`, `spoken` (the word that is said now), `important`, `importantSize`, `reveal` (words come in as they are said). A color is `"#ffd60a"` or one of the names in `picture/color.blood` (`"cream"`), and `false` switches it off. The settings' own names go in `style`: `{"style":{"caption.wordSpacing":0.5}}`.

**Words** are `[{"text","start","end","highlight"}]` or `[["Hello",0.5,0.8]]`, in seconds of the file, so they stay right for a clip that is trimmed, cut or played faster. With `timeline` they are seconds of the timeline. They may come after the first line of the message instead. This package reads no files: who has the words sends them.

**Captions** end after `count` words, at the end of a sentence, at a pause of half a second, and where a recording goes on with another part of its file, so that a pause that was cut out counts too. No word is taken to last longer than 1.5 s, so one that lasts up to the next hides no pause. A list of phrases ("okay so today" as one item) keeps each as a caption of its own; one longer than `count` becomes a few of about the same length. With `lines` in place of `words` each line is one caption as it stands, also with two sentences and over a cut of its recording; lines that no clip plays are named in `notShown`. With `timeline` and `replace` the new captions take the place of all captions of their track in that time, with `clip` or `media` of those of that recording and of no recording. Something else there refuses it by name. One that nothing follows stays at least 0.8 s. They belong to their recording and follow it. Their lower edge is 0.45 of the frame's height below its middle, 0.3 in a tall frame, however many lines they have, until somebody gives them a `y`. How many lines that is, is worked out from about how wide bold letters are (`low.blood`), since nobody measures letters here: near the edge of a line it can be one off.

A clip that plays backwards has no words: it is neither heard nor captioned.

**Inside compound clips** (`voice.blood`) is heard and captioned what plays there and is not muted or hidden. The captions are in the scene the clip is in and belong to the compound clip. When two recordings speak in it, `"words"` has a list for each file: `{"clip":"box","words":{"rec":[["so",0.5,0.8]],"guest":[["yes",20.5,21]]}}`. `"media"` means only clips of the scene itself: `"alsoIn"` in the answer names compound clips that play the file too.

**Words without full stops**, as some recognisers write and some people paste: twelve or more with less than one end of a sentence in forty. Then a pause of 0.3 s ends a caption, and the words between two pauses are shared out evenly, 3, 2 and 2 rather than 3, 3 and 1.

**Made again by a person.** "Make captions again" keeps what the person wrote: a caption with a word that was put right, added or taken out has `text.written`, and its words stand in the new ones in place of what was heard in all of its time, also when nothing was heard there. Captions on another track than the usual one go back there, each with the look of the first one there; where something else is in the way, a caption goes to the usual track. An agent's `"replace":true` is refused where a person wrote, as before.

**Apart from the others.** A look counts for all captions of a track. The button "Give this speaker an own look" (several recordings speak), or the same for several selected captions, puts them on a track of their own right above.

**Names.** `text.names` keeps a list in `Project.data`, and the Text tab has a field for it: a comma between two names, or a semicolon where a name has a comma itself. In a message each entry is one name. Every new caption writes them like that, whatever was heard as "bali" or "dewi lestari"; signs around a word stay. Words without any capital also get the names that stand inside the sentences of the other texts of the project. Before the engine listens, `text.hear` hands it both as `names`: on 100 Indonesian sentences 148 of 170 names were right with a list of 30 and 105 without, and 85 instead of 83 of 100 words.

**Captions from speech.** Three messages that change nothing hold the rules; the engine (`web/speech/`) only measures and runs the model.

1. `text.hear` says what is to be heard: the parts of each file that clips play and half a second around them, without what was heard before (`"heard":{"take-1":[[0,60]]}`; words that came without it are those of the whole file). Left out: sounds of the library, what is muted or hidden, songs whose beats are known, files in which nobody spoke, and those a person said no to (`text.listen.FILE` in `Project.data`: `yes` or `no`). When nothing but music plays, it is heard. The language is that of the message, or `text.language` in `Project.data`, or it is found.
2. `text.speech` with `from`, `step`, `levels` (dB, a number for every `step` seconds), `length` of the file and `spent` (seconds spent asking) answers `"ask":[[0,10]]`: the model is asked how sure it is that nobody speaks there. The same message comes again with `"doubts":[[0,10,0.6]]`, until it answers `"write":[{"from","until","hear":[a,b]}]`: parts of at most 28 s, cut where it is quiet, each heard a second further on both sides. `"asks":false` for a model that can't say it.
3. `text.heard` with a part's `from`, `until` and `hear`, its `levels`, and `"segments":[{"nobody","sure","words":[["so",0.5,0.8,0.9]]}]` (the last number: how sure the model was of the word, if it says) answers `"words"` and `"heard"` as `media.words` takes them. A word goes with the part its middle is in. Dropped: segments with `nobody` over 0.6 and `sure` under -1, a part with nothing but a farewell ("Thank you for watching") that the model is less sure of, a word in a pause half a second from the voice, marks for sounds ("[Music]"), and a phrase said more than four times in a row. A word that lasts over a pause ends where the voice does.

Different from the first editor: it hears the mix of the timeline, here each file is heard by itself. So a file is heard once, its words follow its clips, and agents read the same words. Two voices in two files at once are written apart. In a quiet recording a pause is lower than -40 dB: 25 dB under its loud parts.

**Fonts.** Ten families come with the editor (`web/fonts`): those of `SHIPPED` in `fonts.blood`. `"fonts":["My Font"]` in a message names the ones that are here besides them, of files a person brought and, from the page, of the computer. A text may name any other: it is drawn in Arial then, and the answer of the message, the panel and `export.check` say so. In the page the panel then has "Get it from Google Fonts" (`server/fonts.js`), and "Choose another": both answer `"needs":["font"]`, the first with the `"font"`. `"font_get"` says which families can't be fetched (`never`) and which are on their way (`coming`).

**Saved styles** are in the data of the project (`text.saved.NAME`, and `text.default` for the one new texts get), so they stay when a text goes. A project from before has them on its texts: they are read there, and the next save or forget brings them over. They are kept beside the projects too (`own.blood`, `"library"` in `wants.txt`), so every project offers them, and the chosen one is chosen in each that says nothing else. What a project has under a name counts there. Undo takes a style out of the project, not out of what is kept beside it; `text.forget` takes it out of both. What was taken away is kept there under `gone`, the last twenty, and a button under the tiles brings the last one back. One of the six that always are there is only hidden: a text that names it still gets it. `captions` there is the style chosen for captions in every project, over `default`.

**Packs** are folders a person puts beside the projects, `packs/<id>/`, with what somebody else made (`server/packs.js`):

```
packs/short-form/
  pack.json                             {"name":"Short form"}; also description, version, author, license, homepage, retired
  skills/hook/SKILL.md                  a text for agents, with "name" and "description" at its head
  presets/bold.json                     {"name":"Bold","style":{"color":"#ffd60a"},"animation":{"in":{"type":"pop","duration":0.3}}}
  templates/opener.bopcut-template.json a file of .library/templates as it is, and in templates/files/ the files it plays
  fonts/pen.ttf                         .ttf, .otf, .woff, .woff2
  sfx/, music/                          sounds, in folders too: sound.find has them under "library"
```

`<id>` is made of letters, digits, `.`, `_` and `-`. Nothing in a pack is run, links are not followed, and other files are only named. A pack counts within two seconds, without a new start, and at once for `agent.packs`; the page asks again when a person comes back to its window. At most 500 files and folders are looked at in a pack and 5000 in all of them, and 256 MB of fonts. A damaged one is named by `agent.packs` with the reason, and nothing else waits for it. A person can't change a pack here: it goes with its folder.

The server gives this package the styles as `"packs"`, apart from `"library"`, since what is in there is stored as the person's own. They are listed as `short-form: Bold` after the person's own, the templates as `short-form:opener`, the fonts by their family; a family that is here without the pack is not theirs. What a file of such a template is, its file says; what the template says of its maker (`credit`) is left out. A style that is saved under the name of a pack's is the person's copy and stands in its place. The looks have the names of settings that a saved style has; one that is none is left out.

## The Text tab

`panel.blood` says what stands in it, `press.blood` what a press does: the step of a message, as a person's. In the bin: a text, a title, captions and their style, styles, templates. A tile of a style has a cross (or the Delete key) that takes it away. In the settings, while a text is selected: its words, font, size, color, place, styles, how it comes and goes, and the rest behind "more". A word the person has just written another way comes along as `"heard"` and `"written"`: the panel offers to change it in the other texts as well (`elsewhere`), which is `text.fix`. What changes the look of a caption changes all captions of its track, but those a person switched to "Change only this caption" (`text.alone` on the clip). "Add captions" reads `"words"`, the words of each file by the file's id, and `"heard"`. What is not heard yet comes back as `"needs":["heard"]` with `"hear"`, `"seconds"` and `"language"`, as from `text.hear`, and nothing changes. The page has the engine listen (`web/speech/README.md`) and sends the same press again, with the files that could not be heard in `"without"`. The panel has the spoken language (`text.language`) and, when a song or a second recording plays too, a switch for each file ("Listen to").

## What is held by a test

| Behaviour | Test |
|---|---|
| A text, its words, size and place | `style_tests` "a title in one message" |
| Font, color, alignment, background, outline, glow, shadow, line height | `style_tests` "every short name of a look" |
| A second outline, boxes around lines and words, words that pop in, the size of the word being said, space between words, the widest line | `panel_tests` "a second outline", "an outline in pixels", "boxes around lines" |
| A font that is not here is named, with what is drawn instead, and can be fetched where that can be | `fonts_tests`; `server/tests/fonts.test.mjs` |
| Styles with a name | `style_tests` "a style by its name", "a look is saved under a name", "saved styles stay", "a style from before" |
| Saved styles in every project | `own_tests` |
| Styles, fonts and templates of packs: after the person's own, and never kept as theirs | `packs_tests`; on the disk `server/tests/packs.test.mjs` |
| What a person set stays | `style_tests` "what a person set", "a person's own change"; `retime_tests` "captions that are locked"; `template_tests` "what a person filled in" |
| Words to captions, breaks, the look for the frame | `caption_tests` "a recording is captioned", "without a style", "a caption has at most count words" |
| Words of a trimmed or faster clip | `caption_tests` "times are seconds of the file" |
| Captions follow a move, a cut and a speed | `caption_tests` "captions follow their recording" |
| Only what clips play is heard, once; faster clips | `hear_tests` "only what the clips play", "a clip played faster" |
| What is said inside compound clips: heard, captioned where it shows, one press | `voice_tests` |
| Captions leave music out (#2266), a person's choice | `hear_tests` "music with its beats found", "what is muted" |
| Captions only where somebody speaks (#2272) | `speech_tests` "speech is found between music", "silence is not asked about", "what the model can't be asked", "a word that the pieces cut in two" |
| Long recordings in parts, no word twice or cut | `speech_tests` "long speech is cut", "a word belongs to the part" |
| Made-up words dropped, word edges at the pauses (L004) | `speech_tests` "what the model made up", "a word is as long as the voice" |
| Not captioned twice; new ones for old ones, whose they are | `caption_tests` "the same words", "captions with times of the timeline" |
| Pauses that were cut out, or that a long word hides | `caption_tests` "a pause that was cut out" |
| Phrases stay whole | `caption_tests` "phrases are captions of their own" |
| What goes with a caption that goes is let go | `retime_tests` "what goes with a caption" |
| Words per caption, and back | `retime_tests` "words are shared out again", "the last caption is as long as before" |
| Low in the frame, the lower edge in one place | `caption_tests` "captions keep their lower edge", "the lower edge stays" |
| A misheard word everywhere | `retime_tests` "a word is fixed" |
| Other words, times kept | `retime_tests` "one text gets other words", "words and their times", "times that don't fit" |
| Words that matter | `retime_tests` "words that matter"; `guide_tests` "who tries to mark a word with a look" |
| In two and in one | `retime_tests` "a caption is cut in two" |
| Filler words | `retime_tests` "filler words", "fillers are sounds" |
| `.srt` and `.vtt` out, in compound clips too | `subtitles_tests` "captions go out", "times are written", "captions in a compound clip" |
| A subtitle file without words that were trimmed off (#2280) | `subtitles_tests` "plain titles, hidden captions" |
| `.srt` and `.vtt` in | `subtitles_tests` "a srt file", "a vtt file", "cues that start together", "what goes out" |
| Templates, their fields and warnings | `template_tests` "a template goes above", "each design", "a color turns", "what the design still says" |
| Longer and shorter, start and end kept | `template_tests` "a template gets longer" |
| A template that was very short is whole again (#2281) | `template_tests` "a short template is whole again" |
| Another frame | `template_tests` "a template is laid out again" |
| The Text tab: what it shows, and each press | `panel_tests` |
| Words without full stops: shorter pauses, even shares | `names_tests` "words without full stops" |
| Names as the person writes them | `names_tests` "names are written", "in a list each entry", "other texts", "the engine is told" |
| Words that may be misheard, one put right | `review_tests` |
| Captions in one press: the engine listens when words are missing; language and files that are listened to | `panel_tests` "captions are made of the words", "the language that is spoken" |
| The guides for agents | `guide_tests` runs each of their lines |
| Refusals in one line, and nothing stops the module | the tests "refusals of …", `template_tests` "no message stops the module" |

Not in this package:

| Behaviour | Why |
|---|---|
| Typing sound (#2268, #2278) | It makes sound files. This package has no files |
| Hearing itself, and where the model comes from | `web/speech/` and `server/models.js` |
| A list of names for the recogniser | `text.fix` puts them right after |
| Snap to words (#2265) | `timeline` has it (`snap.blood`) |
| Turned text (#2261), how letters look | `picture` and the player |
| A full disk (#2264) | The server saves |
| Own templates | `mine_tests`. `choices_tests`: what changes each time, pictures, the settings of one, a file of one; on the disk `server/tests/templates.test.mjs`. Open: bringing clips up to date with a template that was saved again, and how the first editor turned or moved a whole template |
| A size measured from the letters | No widths here: the size is worked out from the number of letters, and `fit.width` and `fit.lines` let the player make it fit |

## Where the rules are from

`docs/agent/captions.md`, `visuals.md`, `compounds.md` and `docs/behaviour.md`. Where they are silent, these tests of the first editor were read, and no other code of it: `transcription/` caption, service-captions, glossary; `subtitles/` rechunk, build-subtitle-text-element, srt, vtt-import, overlapping-cues, glossary-captions; `agent/` captions-op, words-per-caption-op, caption-highlight, captions, silence-plan, template-op; `text/` caption, caption-edit-match, starter-presets, fit-new-text, typing-times, text-case, caption-trimmed-edit; `export/` subtitle-file; `templates/` templates, renew.
