# Where the new editor comes from

`node blood/check/origin/check.mjs` compares every file in `blood/` with the last tree of the project this repository was forked from, and fails when something is shared. Plain Node, no packages: 3 seconds and 130 MB, or 17 seconds and 300 MB with the old editor of today.

```sh
node blood/check/origin/check.mjs             # against fork.prints; needs no history
node blood/check/origin/check.mjs --all       # every listed and reported item
node blood/check/origin/check.mjs --no-main   # leave the old editor of today out
node blood/check/origin/check.mjs --history   # from git's history; fails if fork.prints differs
node blood/check/origin/check.mjs --write     # make fork.prints again
node blood/check/origin/selftest.mjs          # plants copies and looks for them
```

## The two old trees

- **The fork's tree** is commit `cf5e79e91`: the parent of the first commit made here. Up to it no commit has an author of this repository; after it every commit has. Shared with it: **fails**.
- **The old editor of today** is `origin/main`, without what the fork's tree has too. That code was written here. Shared with it: **listed**. It is left out when `origin/main` is not in the checkout.

`fork.prints` holds the fork's tree as hashes only: no line of its code. It is made once, and again only when a limit in `scan.mjs` changes.

## What is compared

| What | How | Shared with the fork's tree |
| --- | --- | --- |
| Whole files | git's id; the same after line ends are made equal; the same with all spaces taken out | fails from 80 bytes, listed below |
| Code: JavaScript, TypeScript, WGSL, GLSL, CSS, HTML | a run of 28 tokens. Comments, spaces, semicolons, last commas and the kind of quotes don't count | fails |
| The same with other names | a run of 48 tokens where a name counts only as "the name of 5 tokens ago", and a text as "a text" | fails |
| Texts for a person | a text in quotes with two words, or one word beside a value, equal but for case and signs | fails, unless in `allowed.txt` |
| One-word labels | a word written as a label ("Split"), outside tests and samples | fails, unless in `allowed.txt` |
| Sentences of comments and documents | equal but for case and signs | fails from 6 words, reported at 5 |
| Names | names of three parts or more: `snapThresholdPx` is `snap_threshold_px` | a Blood file with 4 from one old file fails, unless in `allowed.txt` |
| Tables of settings | a number with its name: `paddingY: 42` is `PADDING_Y = 42` | a file with 5 from one old file fails, unless in `allowed.txt` |
| Rows of numbers | four numbers in a row, not all small | reported |

A shader inside a template or a raw text is read as code, so it is found in a `.wgsl` file too. Blood and Rust files go through the code scans as well: a formula can be the same in both.

`blood/pkg/` is the copied toolkit and has its own origin. `toolkit.txt` has the id every file has in the toolkit's repository at the copied version; a file that differs fails, unless the list says it was changed here. Its files are also compared as whole files with the old trees.

`blood/NOTICES.md` has to name every copied package and its version, every font, picture or sound in `blood/`, and everything the page takes from another address.

## `allowed.txt`

The reviewed list. `text` lets a text, label or sentence stay. `seen` says two files that share names or numbers were looked at. `run` does the same for a run of tokens, by the keys the check prints. Every group says why.

## How the limits were measured

Unrelated code of the same kind: three.js, zod, mediabunny and the toolkit's own browser host, 1,090 files with 1.18 million tokens. Counted: runs they share with the fork's 436,509 tokens.

| Tokens in a run | 12 | 16 | 20 | 24 | 28 | 32 and more |
| --- | --- | --- | --- | --- | --- | --- |
| Shared runs, tokens as they are | 477 | 79 | 14 | 0 | 0 | 0 |

At 20 the shared runs are idioms (`for (let i = 0; i < x.length; i++) { const y = x[i]`). At 24 the only one in `blood/` is a row of field names of the project file. So the limit is 28.

With other names, unrelated code shares runs of any length: import lists, tables, one line said over and over. Those have little variety. At 48 tokens every one of the 7,056 shared runs fell into 9 or fewer of 64 buckets, and 91% of the fork's own runs into 12 or more. So a run counts from 48 tokens and 12 buckets.

Planted copies, 300 pieces of the fork's files put into other files (`selftest.mjs --history`):

| Tokens in the piece | As it is | Reformatted | Names changed |
| --- | --- | --- | --- |
| 20 to 27 | 0 of 40 | 0 of 40 | 0 of 40 |
| 28 to 34 | 17 of 31 | 17 of 31 | 0 of 31 |
| 35 to 47 | 55 of 55 | 55 of 55 | 0 of 55 |
| 48 to 62 | 42 of 42 | 42 of 42 | 21 of 42 |
| 63 and more | 131 of 131 | 131 of 131 | 129 of 131 |

The two long pieces that passed with other names are lists of imports and of types: too little variety to count.

Shaders alone: all 258 pieces of 35 tokens or more as they are and reformatted, all 180 of 63 or more with names changed. `fork.prints` keeps about one run in five (winnowing), which is why a run is sure to be seen only from 35 tokens, and from 63 with other names.

The other limits, in the same unrelated code and the 190 files of the copied toolkit: no shared sentence of 5 words or more; at most 2 names from one old file in a Blood file; at most 2 named numbers from one old file.

## What it cannot see

- A structure or an idea that was carried over with every line written new.
- Code moved to another language, unless names, numbers, comments or a formula came along.
- A copy shorter than the limits, or with other names where the code is a plain list.
- A picture that was drawn again, or a file that was changed in more than its spaces.
- Part of a sentence, or a sentence with one word changed.
- Fingerprints are 52 bits. A false match can happen: about once in 90,000 runs of the check today, once in 9,000 when `blood/` is ten times as big. With the history in the checkout the report gives the old line to look at.
