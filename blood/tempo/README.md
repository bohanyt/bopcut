# tempo

Time for the editor: moments and lengths in ticks, frame rates as fractions, times as text. No other package is needed.

- **Ticks.** `Time { ticks }`, 120,000 a second, so a frame is a whole number of ticks at 24, 25, 30, 50, 60 and the NTSC rates. A file stores it as a JSON whole number, so every answer is within ±(2^53 − 1): `Time.LEAST` to `Time.MOST`.
- **Sums stop at a limit; they never wrap or trap.** Not an error or an option: callers chain them (`a.add(b).sub(c).max(Time.ZERO)`), no timeline reaches 2,378 years, and a trap would end the module. `at_limit()` tells. It costs one saturating add and two compares.
- **What comes from outside gets an option or a reason:** `Time.from_seconds` is `None` for what is no number or does not fit, `Time.read` fails with a `Misread` that has words for a person.
- **Floats round as JavaScript's `Math.round`:** a half goes up, also below zero (-2.5 is -2). That holds for seconds, speeds and `Time.nearest`, so the page and the server get the same tick. It is `floor(x)` and a compare; `floor(x + 0.5)` is wrong just under a half and above 2^52.
- **Rates** are `Rate { numerator, denominator }` as stored. `==` compares what is written, `same_speed` the speed. Usable up to 120,000 a second; any other rate counts as 30, as the file reader takes a missing part. `Rate.matching(29.97)` is 30000/1001.
- **Frames** come from `rate.grid()`. Frame `n` begins at `n × 120000 × denominator / numerator` ticks, worked out from `n` alone, in 128 bits where 64 are too few. Nothing adds up over hours.
  - A tick between two frames belongs to the frame that has begun (`frame_at`, `floor`). The frame that begins nearest is `nearest_frame`; exactly between two, `nearest` takes the later one, also before zero.
  - A frame that begins between two ticks (144 a second: 833⅓ ticks) has the next whole tick as its first (`start_of`).
  - So frame → tick → frame and tick → frame → tick → frame stay where they are, for every usable rate.
- **Text.** `Clock` (`1:30`), `Tenths`, `Hundredths` (`1:30.50`) and `Frames` (`00:01:30:12`) show the unit that has begun. At 29.97 and 59.94 `Frames` counts 30 and 60 to a second: non-drop, one text for each frame, a frame field that never reaches the rate. `DropFrames` is `00:01:30;12`. Before zero it is the same text with a minus.
- **Reading** goes by the number of parts: `90`, `1:30`, `1:02:03`, `0:01:30:12`. A fraction follows a point or a comma; `;` before the frames means drop-frame.
- **Tests.** `rows_tests.blood` is made by a script: inputs with the answers worked out apart, in whole numbers of any size. At the usual rates they are what the editor before this one answers. `random_tests.blood` takes seeds: `blood test tempo/random_tests.blood --engine vm --seeds 100:40`.
