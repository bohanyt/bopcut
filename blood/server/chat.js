// The chat of a stream that is over, as numbers a package can count with. yt-dlp writes it as it was sent: a line of
// JSON for every moment, with the names and the pictures of the writers. Only when something was written and what it
// says is read here, and nothing that says who wrote it leaves this file.

/** How many seconds are counted together. */
const STEP = 5;
/** So often a text has to come in one step to be told, and so many of them are told. */
const [OFTEN, TOLD] = [3, 3];
const LONGEST = 40;

const textOf = (message) =>
	(message?.runs ?? [])
		.map(({ text, emoji }) => text ?? (emoji?.isCustomEmoji ? emoji.shortcuts?.[0] : emoji?.emojiId) ?? "")
		.join("")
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
