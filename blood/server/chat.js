// The chat of a stream that is over, as numbers a package can count with. yt-dlp writes it as it was sent: a line of
// JSON for every moment, with the names and the pictures of the writers. Only when something was written and what it
// says is read here, and nothing that says who wrote it leaves this file.

/** How many seconds are counted together. */
const STEP = 5;
/** So often a text has to come in one step to be told, and so many of them are told. */
const [OFTEN, TOLD] = [3, 3];
const LONGEST = 40;
/** A moment of a chat is so many seconds long, so far from the next one, and so many people write in it. */
const [MOMENT, APART, FEWEST] = [10, 60, 3];
/** So many moments are told at most, and so many letters of a text. */
const [MOMENTS, SHOWN] = [12, 60];

const textOf = (message) =>
	(message?.runs ?? [])
		.map(({ text, emoji }) => text ?? (emoji?.isCustomEmoji ? emoji.shortcuts?.[0] : emoji?.emojiId) ?? "")
		.join("")
		// Who answers somebody writes the name of that viewer.
		.replace(/@[^\s@]+/g, "")
		.replace(/\s+/g, " ")
		.trim();

/** What was written, from the lines of a `live_chat.json`: `[[second of the video, writer, text]]`, a number for each writer. */
export async function chatOf(lines) {
	const writers = new Map();
	const out = [];
	for await (const line of lines) {
		let replay;
		try {
			replay = JSON.parse(line).replayChatItemAction;
		} catch {
			// The last line of a chat that was cut off.
			continue;
		}
		const second = Number(replay?.videoOffsetTimeMsec) / 1000;
		// What was written while people waited for the beginning stands at 0.
		if (!(second > 0)) continue;
		for (const { addChatItemAction } of replay.actions ?? []) {
			const item = addChatItemAction?.item ?? {};
			const said = item.liveChatTextMessageRenderer ?? item.liveChatPaidMessageRenderer;
			if (!said) continue;
			const who = said.authorExternalChannelId ?? said.id;
			if (!writers.has(who)) writers.set(who, writers.size);
			out.push([second, writers.get(who), textOf(said.message)]);
		}
	}
	return out;
}

/**
 * The chat beside the seconds `from` to `to` of the video, by the seconds of the file that shows them:
 * `{ step, counts, people, said }`. `counts` and `people` have a number for every step: the messages, and how many
 * different people wrote them. `said` are the texts several messages had, as `[second, text, how often]`.
 */
export function countChat(chat, from, to) {
	const steps = Array.from({ length: Math.max(1, Math.ceil((to - from) / STEP)) }, () => ({ count: 0, people: new Set(), texts: new Map() }));
	for (const [second, who, text] of chat) {
		if (second < from || second >= to) continue;
		const step = steps[Math.floor((second - from) / STEP)];
		step.count += 1;
		step.people.add(who);
		const same = text.toLowerCase().slice(0, LONGEST);
		if (same) step.texts.set(same, (step.texts.get(same) ?? 0) + 1);
	}
	return {
		step: STEP,
		counts: steps.map(({ count }) => count),
		people: steps.map(({ people }) => people.size),
		said: steps.flatMap(({ texts }, i) =>
			[...texts]
				.filter(([, often]) => often >= OFTEN)
				.sort((a, b) => b[1] - a[1])
				.slice(0, TOLD)
				.map(([text, often]) => [i * STEP, text, often]),
		),
	};
}

/**
 * Where the most different people wrote at once in a whole chat, the busiest first: `[{ from, to, people, said }]` in
 * whole seconds of the video. `said` are the texts that most of them wrote, or the first ones when no two are the
 * same. A command as "!join" is no word about what happened, and does not count.
 */
export function busiest(chat) {
	const all = chat.filter(([, , text]) => !text.startsWith("!")).sort((a, b) => a[0] - b[0]);
	/** How often each writer wrote in the seconds that are looked at. */
	const writes = new Map();
	let end = 0;
	const people = all.map(([from], i) => {
		if (i) {
			const who = all[i - 1][1];
			if (writes.get(who) > 1) writes.set(who, writes.get(who) - 1);
			else writes.delete(who);
		}
		for (; end < all.length && all[end][0] < from + MOMENT; end++) writes.set(all[end][1], (writes.get(all[end][1]) ?? 0) + 1);
		return writes.size;
	});
	const out = [];
	for (const i of [...all.keys()].sort((a, b) => people[b] - people[a] || a - b)) {
		if (people[i] < FEWEST || out.length >= MOMENTS) break;
		const [from] = all[i];
		if (out.some((one) => Math.abs(one.from - from) < APART)) continue;
		const texts = new Map();
		let to = from;
		for (let k = i; k < all.length && all[k][0] < from + MOMENT; k++) {
			const [second, who, text] = all[k];
			to = second;
			if (!text) continue;
			const key = text.toLowerCase();
			if (!texts.has(key)) texts.set(key, { text, who: new Set() });
			texts.get(key).who.add(who);
		}
		const said = [...texts.values()].sort((a, b) => b.who.size - a.who.size).slice(0, TOLD);
		out.push({ from: Math.floor(from), to: Math.ceil(to), people: people[i], said: said.map(({ text }) => (text.length > SHOWN ? `${[...text].slice(0, SHOWN).join("")}…` : text)) });
	}
	return out;
}
