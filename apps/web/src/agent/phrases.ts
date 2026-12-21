/** Words less than this apart, in seconds, go on one line. */
export const PHRASE_GAP = 0.5;
const MAX_PHRASE_SECONDS = 12;
const MAX_PHRASE_WORDS = 25;

/** Whether a word goes on the line of the words before it: no long pause, and the line not too long already. */
export const joinsPhrase = (line: { start: number; end: number; words: number }, word: { start: number; end: number }): boolean =>
	word.start - line.end < PHRASE_GAP - 1e-9 && line.words < MAX_PHRASE_WORDS && word.end - line.start <= MAX_PHRASE_SECONDS;
