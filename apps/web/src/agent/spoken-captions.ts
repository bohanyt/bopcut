// The captions of what characters and narrators say: a few words on one line, each word as it is said.
import type { Heard } from "./acting/said";
import type { AgentElement } from "./elements";

/** The outlines of the captions, a color for each speaker in their order. */
const OUTLINES = ["#7a3d12", "#a3245f", "#2f6b2a", "#1f4e8c", "#5b2a8c", "#8c1f2b"], NARRATOR_OUTLINE = "#1b2a55";
/** The outline of one of `names`; the narrator's for anybody else. */
export const outlineOf = (names: readonly string[], who: string): string => { const order = names.indexOf(who); return order < 0 ? NARRATOR_OUTLINE : OUTLINES[order % OUTLINES.length]; };

/** About how wide a text is in the bold caption font, in font sizes. */
const widthOf = (text: string) => [...text].reduce((sum, letter) => sum + (/[mw]/i.test(letter) ? 1 : /[\p{Lu}\p{N}]/u.test(letter) ? 0.74 : /[iljtfr.,'!:; ]/.test(letter) ? 0.38 : 0.63), 0);

/** A few words at a time on one line, each word as it is said, outlined in the color of its line. Their agent ids are `<id>-caption-<n>`. `length`: when all of it ends; `start`: where second 0 is on the timeline. */
export function spokenCaptions(lines: readonly { outline: string; words: readonly Heard[] }[], { canvas, id, start, length, fps }: { canvas: { width: number; height: number }; id: string; start: number; length: number; fps: number }): AgentElement[] {
	const frame = (time: number) => Math.round(time * fps) / fps;
	const tall = canvas.height > canvas.width, size = tall ? 4.8 : 6.4, room = Math.round(canvas.width * 0.85);
	// On one line: a second one would jump in when its first word is said, and jump the first one up.
	const fits = (room * 0.96) / ((size * canvas.height) / 90), most = Math.min(11, fits);
	const groups = lines.flatMap(({ outline, words }) => {
		const out: { outline: string; words: Heard[] }[] = [];
		for (const word of words) {
			const last = out.at(-1), before = last?.words.at(-1);
			if (last && before && word.start - before.end < 0.8 && widthOf([...last.words, word].map(({ text }) => text).join(" ")) <= most && !/[,.?!…]$/.test(before.text)) last.words.push(word);
			else out.push({ outline, words: [word] });
		}
		return out;
	}).sort((a, b) => a.words[0].start - b.words[0].start);
	return groups.flatMap(({ outline, words }, i): AgentElement[] => {
		const from = frame(words[0].start), next = groups[i + 1]?.words[0].start ?? length;
		const to = frame(Math.min(next, words[words.length - 1].end + 0.35, length));
		if (to - from < 1 / fps) return [];
		const text = words.map((word) => word.text).join(" ");
		return [{
			agent_id: `${id}-caption-${i + 1}`, name: text.slice(0, 40), start: start + from, duration: to - from,
			params: { "transform.positionY": Math.round(canvas.height * (tall ? 0.25 : 0.36)) },
			caption: {
				text,
				words: words.map(({ text: word, start: at }, w) => ({ text: word, start: w ? Math.max(0, at - from) : 0, end: Math.max(at - from + 0.02, (words[w + 1]?.start ?? to) - from - 0.001) })),
				style: {
					fontFamily: "Montserrat", fontWeight: "bold", fontSize: Math.round(size * Math.min(1, fits / widthOf(text)) * 100) / 100, color: "#ffffff", textAlign: "center", "stroke.inner.color": "#000000", "stroke.inner.width": 0.09,
					"stroke.outer.color": outline, "stroke.outer.width": 0.22, "caption.reveal": true, "caption.revealFade": 0, "caption.maxWidth": room, "caption.noOrphan": true,
				},
			},
		}];
	});
}
