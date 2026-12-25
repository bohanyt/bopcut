# Agent guide: Captions

Part of the [bopcut agent guide](../../AGENT.md): native styled captions.

## Native styled captions

Use one text element per phrase on a normal `text` overlay track. A caption is a text element with a `caption` timing payload; text, transforms, effects, selection, copy/paste, and undo keep their normal behavior. The canonical editable text is `params.content`; snapshots also expose `caption:{text,words,approximate}`. No image assets are needed. Subtitle imports also create caption payloads with estimated word timings.

In bundles and draft `add`, use `caption:{text,words?,preset?,style?,highlight?}` instead of `text`. Draft `set` accepts a partial `caption` object (for example, only `style` or `preset`). `words` is an ordered array of `{text,start,end,highlight?}`; times are seconds relative to the untrimmed element, intervals are half-open, and words must match the whitespace-separated text. Trimming or splitting advances the timing window using `trimStart`. Gaps are allowed. Small misfits of real speech times are put right: a word that runs into the next one ends where that starts, and a last word that ends up to 0.25 s after the caption ends with it. Anything else is refused, naming the word. If omitted when creating a caption, words divide the duration evenly and are marked `approximate:true`.

**Captions that follow their voice clip.** A draft `add` of a caption (or any text) can take `captionOf`: the `agent_id` or id of the audio or video clip on the same timeline whose words it shows (added earlier in the same draft or already there); anything else fails the op. The snapshot shows the link as `captionOf` (the clip's id). An edit to that clip, in a draft or in the editor, then carries over to the caption in the same step (one Undo takes back both), so the words stay on the moment of the file they caption:
- Moving the clip moves the caption by as much, keyframes and all.
- Trimming it drops the words it no longer plays (a word goes with the part of the file under its middle), and the caption starts at its first kept word and ends at its last; a caption left with no words goes. The kept words keep their timings and `params.content` keeps only them.
- Splitting it splits the caption between the pieces: the piece that keeps the clip's id keeps the caption (and its `agentId`); each other piece gets a new caption without one. A clip a `replace` op swaps passes its captions to the new clip.
- Deleting it deletes its captions.
- Cutting both at once (the `cut` op, or a split of every track in the editor) shares the caption out the same way: each piece keeps the words it covers and belongs to the part of the clip under it.
- A caption the same edit changed itself, and a locked one, stay as the edit left them. A text without word timings counts as one word over its whole length.
- A caption copied together with its clip follows the copy; one copied alone is plain text.
- **Make captions** in the Captions panel links its captions too. The transcript is of the timeline's mix, so each word goes to the clip clearly loudest when it is spoken (at least 6 dB above every other clip playing then, counting volume, keyframes and fades): a voice over a music bed set lower links to the voice; a voice over a video's own sound at about the same level, or a clip inside a compound clip, is not linked. A caption whose words come from two clips is split where the speaker changes. Without word timings (the model in the browser), a caption is linked when one clip speaks throughout it. Nothing is linked when the timeline changed while the transcript was made. Imported subtitle files are not linked.

**Captions of what is said:** `captions` makes them from the words the clips heard on the timeline have, so you do not write out every caption with its words:

```json
{"op": "captions", "count": 3}
```

- `count`: at most so many words each (1 to 20, default 3). A new caption also starts after a pause and at the end of a sentence.
- `match`: the clips that speak, when not everything heard is to be captioned. They may be locked, not muted.
- `track`: the text track they go on (default `Captions`, made when it is not there). Captions that start at the same moment go on a second one.
- `preset`, `style` and `highlight` as in a caption of your own. Without `preset` they take the person's default text preset. When there is none and no `style` is given, they take a starter one, and the result names it (`preset`): `Bold` in a tall frame, `Keyword` in another. `style: {}` leaves them plain. They stand where the Captions panel puts them, low in the frame; `params` (`{"transform.positionY": 200}`) go on every one of them after that.
- The [glossary](mcp.md)'s fixes and emphasis words are used.

Each caption follows the clip whose words it shows (`captionOf`) and is named `cap-1`, `cap-2`, …. The result has `captions` (how many), `track`, `seconds` (from the first to the last), `guessedTimes` (captions whose word times are a guess: takes of the script that nothing has listened to) and `withoutWords` (clips heard whose words nobody has: get those words if somebody speaks in them). Sound is not listened to: get the words of the recordings first, or give them with `words` ops, also in the same draft. The op is refused when most of these words have captions already, and when one would overlap another clip of its track (name another `track` then).

**Short captions:** `words-per-caption` makes captions on the timeline again with at most `count` words each (1 to 20), from the times their words have, as the caption menu's **Words per caption** does. A new one also starts after a pause and at the end of a sentence:

```json
{"op": "words-per-caption", "count": 3, "track": "Captions"}
```

`track` takes every caption of one track (by name or id), `match` the captions you name; without either it is every caption of the timeline. Each new caption has the look, place and voice link of the one its first word was in, so set the style before or after, whichever is shorter. The first piece keeps the `agentId`; the next ones are `<agentId>-2`, `<agentId>-3`. The result has `from` and `to` (how many there were and are), `kept` (left as they were: they have keyframes, or are trimmed to show no word) and `guessedTimes` (new captions with a word whose time is a guess, as in a caption added without `words`). Locked captions stay as they are; one named in `match` fails the op.

Editing text in the properties panel or through `set.params.content` preserves matching words in order (including their emphasis and timings). New or replaced word runs divide the available gap between retained words evenly and are marked approximate. If an insertion has no available gap, the whole phrase is redistributed. Punctuation and case edits preserve timings. Emphasis can be toggled per word in the text properties panel. Active-word color takes precedence over emphasis while that word is active.

`style` uses the same flat parameter keys as `params`. All numeric controls below, including font size, letter spacing, and line height, are keyframable using their parameter names:

- `stroke.inner.color`, `stroke.inner.width`, `stroke.outer.color`, `stroke.outer.width`: two round-join outline rings. Widths are outward radii in em (font-size multiples), not Canvas line widths; the outer radius should exceed the inner radius. Rendering order is outer, inner, fill across the whole phrase.
- `stroke.inner.widthPx`, `stroke.outer.widthPx`: pixel aliases. A positive px value overrides em. Zero uses em unless the px parameter has a keyframe channel, in which case the animated px value (including zero) wins. Remove that channel to return to em. The editor shows one width per ring with an em/px switch; switching converts the width and its keyframes, and sets the other parameter to 0.
- `shadow.color`, `shadow.offsetX`, `shadow.offsetY`, `shadow.blur`, `shadow.opacity`: one shadow of the combined outlined text. Offsets and blur are project pixels; opacity is 0–1. Shadow opacity defaults to zero. Text transforms scale both strokes and shadows. Preview quality scales the complete result; export and agent frames remain full resolution.
- `fontSize`: without one (or a scale), a caption comes in at 5, the size of the app's own captions.
- `caption.maxWidth`: wrapping width in project pixels; zero disables automatic wrapping. Captions default to 80% of the canvas width, 75% in a tall frame (a phone app's buttons lie over its right edge). Explicit newlines are preserved. The limit measures glyph advances and spacing; rings and shadows can extend beyond it. A word wider than the limit is kept intact.
- `caption.noOrphan`: move a word from the preceding line to avoid a final one-word line when the pair fits. Explicit paragraph breaks and the width limit take precedence.
- `caption.wordSpacing`: additional space between words in em; `caption.highlightColor`: fill for words flagged `highlight:true`.
- `caption.highlightScale`: how many times the text's size those words are (1 to 3, 1 = the same). Unlike the active-word bump it is part of the layout: the words beside it make room, the line wraps by the width it takes, and its line is as much taller, so nothing overlaps and boxes fit. 1.2 to 1.5 reads as a keyword.
- `caption.activeEnabled`, `caption.activeColor`, `caption.activeScale`: active-word fill and optional scale bump (1 = no bump; on top of `caption.highlightScale` for an emphasized word). The bump is centered on the word and does not reflow lines. Active highlighting is off by default.
- `caption.reveal`, `caption.revealFade`, `caption.revealPop`: words stay hidden until they are spoken, then appear over `revealFade` seconds (default 0.12) and stay. The phrase layout is fixed, so nothing moves as words appear. `revealPop` scales an appearing word from that size to 1 (1 = no pop, 1.3 = a pop from 130%). Reveal is off by default and combines with the active-word highlight.
- `background.shape`: `"block"` (default) puts one box around the whole text; `"line"` gives each line its own box, as wide as that line; `"word"` gives each word its own box. The other `background.*` params (color, padding, corner radius, border, offset) apply to every box. A line's box covers only the words shown so far, so it widens as words are revealed or typed, and a word's box fades and pops in with its word and grows with the active word. Where boxes overlap, a see-through color is laid on once. Presets keep the shape.

The `highlight` shorthand is `{color,emphasisColor?,emphasisScale?,scale?,enabled?}`. It enables active highlighting unless `enabled:false`, uses `color` for the active word, defaults emphasis to that color, sets `caption.highlightScale` only when `emphasisScale` is given, and defaults scale (the active word's) to 1. They are applied in this order, and the later one wins: element `params`, preset style, inline `style`, `highlight`. Existing `fontSize` units remain unchanged: pixel font size = `fontSize * canvasHeight / 90`. A text with no `fontSize` and no scale (in `params` or keyframes) starts at 15, made smaller when that would take more than 80% of the frame's width (75% in a tall frame) or height; set `fontSize` to choose the size yourself.

**Presets.** In text properties, enter a name and choose **Save** to capture the style at the playhead. Saved presets show as chips right under the text field: one tap puts that style on all selected text/caption elements in one Undo step (also available with multiple elements selected). The Text tab of the left panel shows a card per saved preset next to Default text; a click or drag adds text already in that style. Applying a preset leaves text, timings, emphasis flags, and placement intact and replaces animation on the style properties supplied by the preset. Saving an existing name replaces that workspace preset. The × on a chip's corner (shown on hover or focus, always on touch) deletes that workspace preset, with Undo in the message; a pack's preset has no ×. Presets are private JSON files in `AGENT_WORKSPACE/presets/*.json`, each `{ "name": "Readable", "style": { ... } }`, optionally with `"animation": { "in": { "type": "pop", "duration": 0.35 }, "out": { "type": "fade", "duration": 0.3 } }` (either side, written as for `animate`: a preset name or `{ type, duration? }`; a missing length is saved as that preset's own). A preset saved from text with an in or out animation carries it (its chip shows a sparkle), and applying the preset in the editor (a chip, a Text tab card, the default preset on new text and imported subtitles) puts it on the text too; a side the preset does not have stays as the text has it. A caption's `preset` in a bundle or draft copies only the style: give the animation with `animate`. Presets saved from a render hold the style only. Names are case-sensitive; agents can create these files directly with any file name. `GET /api/agent/presets` lists them and skips files that are not valid presets; after them come the presets of [packs](../../AGENT.md#packs-shared-skills-presets-fonts-and-sounds), named `<pack id>: <name>` and listed with `"pack": "<pack id>"`. `POST` saves one; the body must be `application/json` and browser requests must come from the editor's own origin. A save replaces the file that already declares that exact name, and otherwise creates `<name>-<digest>.json`, so names that differ only in case never share a file. `DELETE /api/agent/presets?name=<name>` (same origin rule) deletes every workspace file that declares that exact name and answers with the deleted preset; a pack's preset answers 409, an unknown name 404. Deleting the default preset from its chip also sets no default (Undo sets it again); deleting it through the route or the file leaves the default naming it, and new text is plain until a preset of that name exists again. A preset is resolved once during bundle/draft preparation and its values are copied into the element, so later changes to the preset do not change existing elements. Missing or invalid presets report an error; a bundle import checks presets and captions before it creates the project. A finished export from the editor's Export button also saves the text styles shown in the video that no preset has yet (at most 8, the most used first; not the plain default style), named `From render: <project>` (`Dari render: …` in Indonesian), then `(2)`, `(3)`; it never replaces a preset. New text still starts in the default style. A new workspace starts with six starter styles as ordinary preset files: **Bold** (word by word, the spoken word in yellow), **Outline**, **Box** (a white box per line), **Keyword** (words marked `highlight` in green), **Pop** (each word pops in as it is spoken) and **Title** (tall letters with a shadow, no animation). Yellow active words, pops and green keywords show on caption words; plain text takes the rest of the style. They are written once, by the first request that would make the `presets/` folder (a listing from the editor, a save, a delete or setting the default); a workspace whose folder exists already (even empty) gets none, and a deleted starter does not come back. The folder appears with all six or none, so a write that failed is tried again by the next request; a listing from another site's page never writes them. None sets a font size. Their fonts are Google Fonts, loaded with the other presets' fonts when the Text tab or Captions panel lists them: no font files are bundled with the repository.

**Caption style.** The Captions panel shows the saved presets as tiles under **Caption style**, each in its own look: the default preset first (plain Default text when none is set), chosen unless another one is. Captions made with **Make captions** or imported from a file take the chosen preset; cues with a style of their own (a styled `.ass` file) keep theirs. The choice is kept in the browser for every project and the preset is read again by name when captions are made, so an edited preset applies; a deleted one falls back to the default. When the default is the only choice (no presets, or only the default one), no tiles show. Agents set a caption's look with `preset` or `style` as above.

**Font files.** Put `.ttf`, `.otf`, `.woff` or `.woff2` files in `AGENT_WORKSPACE/fonts/`, or choose **Add font file…** in the font picker, which saves the file there and applies its family. Each file is one face of the family it names inside (its typographic family), with its own weight and italic, so a family's files share one `fontFamily`; a narrow or wide face keeps its own family name, and a WOFF2 file is named after its file name. Use that family as `fontFamily`. These fonts are listed first in the font picker under **Your fonts**. The preview, exports and agent frames load them from the workspace, and their names are never sent to Google Fonts. `GET /api/agent/fonts` lists them as `{family, weight, style, file, version}`. Font collections (`.ttc`) are not read.

For example, after saving a preset named `Readable`, this draft creates two phrases on the same track and adjusts one phrase without replacing it:

```json
{
  "schema": "opencut-agent-draft-1",
  "rev": "captions-1",
  "ops": [
    {"op":"add","track":{"name":"Captions","type":"text"},"element":{
      "agent_id":"phrase-1","name":"Caption 1","start":0,"duration":3,
      "caption":{"text":"Keep text editable","preset":"Readable",
        "words":[{"text":"Keep","start":0,"end":0.7},{"text":"text","start":0.7,"end":1.5,"highlight":true},{"text":"editable","start":1.5,"end":3}],
        "highlight":{"color":"#ffcc00","scale":1.05}}
    }},
    {"op":"add","track":{"name":"Captions"},"element":{
      "agent_id":"phrase-2","name":"Caption 2","start":3,"duration":3,
      "caption":{"text":"One element per phrase","preset":"Readable"}
    }},
    {"op":"set","match":{"agentId":"phrase-2"},"caption":{
      "text":"One editable element per phrase","style":{"caption.maxWidth":1000}
    }}
  ]
}
```

For a bundle, put the same `element` objects in `overlay:[{name:"Captions",type:"text",elements:[...]}]`. Seventy phrases are seventy elements on one text track, not seventy tracks or one element per word.

`group` is stored and reported as `groupId`. Click selects a group, double-click selects a member, and Ctrl+G / Ctrl+Shift+G groups or ungroups.

Preview quality can be selected in the toolbar: Full, ½ (default), or ¼. The choice is stored in the browser and does not reduce export or agent frame quality.
