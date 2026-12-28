# What a person's corrections teach

A person changes what an agent made: the captions higher, the music quieter. Once that is a habit, the next video should begin that way. This package counts such changes over all projects of the person, asks them about what comes again and again, and keeps the rules they agree to. It changes no project.

| Message | Fields | Does |
|---|---|---|
| `habits.list` | none | Every rule with its id, and what the person may be asked about |
| `habits.accept` | `rule`; `text`, `lang` (`en`, `id`) | What was seen often becomes a rule, in other words if they are given |
| `habits.turn_down` | `rule` | It is not asked about again |
| `habits.write` | `text`; `rule` | A rule in the person's words, or other words for one that is there |
| `habits.forget` | `rule` | A rule goes. What was turned down may be asked about again |
| `habits.switch` | `"on":true` | On or off. Off nothing is counted, what was counted goes, and agents get no rules. The rules stay |
| `habits.start` | none | The first rules, 600 bytes at most: the server puts them into an agent's first look at a project |
| `habits.gather` | a person's steps after the first line, a line each | For the server. Answers how much was learnt |
| `habits.take_over` | a text with the person's rules after the first line | For the server: rules from the editor before this one |
| `habits.panel` | `lang` | The part of the settings: `parts`, as in the other tabs |
| `habits.press` | `"key":"on"`, `lang` | A press there |
| `habits.typed` | `"key":"new"` | A text typed there, after the first line |

Only a person decides: `accept`, `turn_down`, `write`, `forget` and `switch` need `"person":true`, which an agent sends once the person said yes. `guides.txt` is what an agent reads.

**A rule never goes before what the person asks for in the project at hand.** Agents read that with every list of rules.

## What is counted

The server has each step anyway, with what stood there before (`project.Step`). So nothing is written while somebody works: the server hands over the person's steps of the open project when an agent is about to begin, before a list of rules, and when the project closes.

A change counts when all of this is so:

- An agent made the clip, and the clip marks the field as the person's (`timeline.is_persons`). What only moved along with something else has no mark.
- It is another value at the end than at the beginning: what was undone, or put back by hand, is nothing.
- It is the one that says what was done. Cutting the front off a clip changes its start, its length and where in its file it begins: only the last counts.

What a person did to several clips at once is one change, by the middle of them. A clip of an agent's that the person took away counts too; its captions go along without a word, and a clip that is there again was only moved.

The fields are start, length, front, speed, and every setting with a number, a switch, a color, a font or a blend mode. Not counted: other tracks, the shape of keyframes, effects and masks one by one, and the wording of a text.

The value a person set comes from the step, also when the project went on since. When the clip is gone by then, nothing is counted.

## When it is worth a question

Three separate changes of the same kind of clip and the same field that agree, and are two thirds of all of that kind. They agree when a setting ended at the same value ("The captions: letter size 14"), or else when all went the same way ("The captions: about 30 px lower", the middle of them). Where a clip starts and how long it is only knows the second. Five questions at most, the most seen first.

What a rule was made from is spent. If the person goes on changing the same, it comes up again and adds to the rule.

## What is kept

One book for the person, outside every project (`library`), on this computer:

`{"seen":[{"kind":"caption","field":"params.fontSize","by":-4,"to":"14","project":"p1","day":"2026-01-02"}],"rules":[{"id":"own1","text":"No music under the talking","day":"2026-01-02"}],"no":["video-gone"]}`

Numbers, switches, colors and fonts, never the words of a text, nor the name of a clip or a file. The latest 12 of each kind of change, 60 kinds, 100 rules of 1000 letters. `no` is what was turned down.

## What an agent reads

`habits.start` is read by small models at every start, so it is short: whole rules, the most seen first, the person's own beside those seen three times, the newer before the older. What has no room is counted: "4 more: habits.list".

## Rules from before

`habits.take_over` makes rules of a text: each item of its lists, or each paragraph where it has no list. Headings, tables and code are passed over, "Evidence: 4 edits in 2 projects" is read as how often it was seen, and a date goes. The same text again adds nothing.

## Tests

| What | File |
|---|---|
| What counts as a change, and what does not | `gather_tests` |
| From changes to rules, and what the person decides | `rules_tests` |
| A text of rules from before | `written_tests` |
| The part of the settings and its presses | `panel_tests` |
| Every line of the guide runs | `guide_tests` |
| With the server: a person's steps, the question, the rule at an agent's next look, a server that starts again | `server/tests/habits.test.mjs` |
