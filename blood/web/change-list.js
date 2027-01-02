// Which clips an AI changed that the person has not answered yet, and the project each of them goes back to: the one
// before the AI's first change of that clip, with everything the person did until then. It knows nothing of the page
// (ai-changes.js shows it) and can be written down for a page that loads again.

const decoder = new TextDecoder();
const encoder = new TextEncoder();
const FORMAT = 2;

const keyOf = (scene, clip) => `${scene}\n${clip}`;
export const keyOfRow = ({ scene, clip }) => keyOf(scene, clip);

/** The ids of the clips inside a track or a scene, as the project file writes them. */
function clipsIn(value) {
	if (!value || typeof value !== "object") return [];
	return Object.entries(value).flatMap(([name, inside]) => (name === "elements" && Array.isArray(inside) ? inside.map(({ id }) => id) : clipsIn(inside)));
}

/** Who may still change a clip and what it is called for an AI are nothing to go through. */
const NOT_SEEN = ["humanFields", "agentId"];

/**
 * What a step (the JSON that goes to the server) does to clips, by their key: "gone", "place" when it is only put
 * somewhere else, which happens to those behind a longer clip too, or "more".
 */
export function touchedBy(step) {
	const all = new Map();
	const add = (scene, clip, what) => {
		const key = keyOf(scene, clip);
		if (what !== "place" || !all.has(key)) all.set(key, what);
	};
	for (const edit of step.edits ?? []) {
		const { do: does, scene, id, value } = edit;
		if (does === "removeClip") add(scene, id, "gone");
		else if (does === "moveClip" || (does === "setClip" && edit.set === "start")) add(scene, id, "place");
		else if (does === "setClip") NOT_SEEN.includes(edit.set) || add(scene, id, "more");
		else if (does === "insertClip" || does === "replaceClip") add(scene, value.id, "more");
		else if (/^(insert|replace)(Track|Scene)$/.test(does)) for (const clip of clipsIn(value)) add(scene ?? value.id ?? id, clip, "more");
	}
	return all;
}

/** What is marked as a person's on the clips of a project, by clip. */
function marksIn(bytes) {
	const all = new Map();
	for (const { id: scene, tracks } of JSON.parse(decoder.decode(bytes)).scenes ?? [])
		for (const { elements = [] } of [...(tracks?.overlay ?? []), tracks?.main ?? {}, ...(tracks?.audio ?? [])])
			for (const { id, humanFields } of elements) if (humanFields?.length) all.set(keyOf(scene, id), humanFields);
	return all;
}

export class ChangeList {
	/** Projects to go back to, the oldest first, `{ text, mine, since, edits, stored }`: its bytes, and what the person did after
	 * it, by clip and as edits in their order. `stored`: from before this page. The last one serves the next clip too, as long as nobody but an AI changed that one. */
	#bases = [];
	/** The clips that the person kept as the AI made them, by key. */
	#kept = new Set();
	/** Those an edit that waits for the person's answer is about. */
	#waits = [];
	/** The clips to answer, by key: `{ base, mine, theirs }`, with what the person did to it after the AI, or "". `theirs`: it
	 * goes back to what they had made of it. */
	#open = new Map();

	get size() {
		return this.#open.size;
	}

	/** A step of an AI that is not done yet. `now()` gives the bytes of the project as it is. */
	agent(step, now) {
		for (const key of touchedBy(step).keys()) {
			const had = this.#open.get(key);
			// What the person made of a clip is where it goes back to: else nothing would say that the AI wrote over it.
			const theirs = !!had?.mine && had.mine !== "place";
			if (had && !theirs) continue;
			const last = this.#bases.at(-1);
			if (!last || last.since || last.mine.has(key)) this.#bases.push({ text: now(), mine: new Set(), since: false, edits: [] });
			this.#open.set(key, { base: this.#bases.at(-1), mine: "", ...(theirs && { theirs }) });
			this.#kept.delete(key);
		}
	}

	/** A step of the person, or of somebody else who is no AI. */
	person(step) {
		// The key for undo takes back what the AI did, or does it again: that is no change of the person's own.
		if (!this.#open.size || /^agent[-#]/.test(step.undo ?? step.redo ?? "")) return;
		this.#bases.at(-1).edits.push(...(step.edits ?? []));
		for (const [key, what] of touchedBy(step)) {
			this.#bases.at(-1).mine.add(key);
			const one = this.#open.get(key);
			if (one && (what !== "place" || !one.mine)) one.mine = what;
		}
		// A clip they moved or trimmed themselves gets a mark for it, and one that only made way for another gets none.
		for (const { do: does, set, scene, id, to } of step.edits ?? []) {
			const one = does === "setClip" && set === "humanFields" && this.#open.get(keyOf(scene, id));
			if (!one) continue;
			if (!to?.length) one.mine = one.mine === "moved" ? "" : one.mine;
			else if (!one.mine || one.mine === "place") one.mine = "moved";
		}
	}

	/** A step of the person that takes back what an AI did: a clip that goes with it is none to answer. */
	undone(step) {
		this.#drop([...touchedBy(step)].filter(([, what]) => what === "gone").map(([key]) => key));
	}

	/** A step that has clips go back: no change of the person's own, but what they do after it is done on it. */
	also(step) {
		this.#bases.at(-1)?.edits.push(...(step.edits ?? []));
	}

	/** Every clip that is another one than in this project, from when the person left: after what the list had then, and
	 * before all that this page saw itself. `now`: see `seen`. */
	since(text, changesOf, now = null) {
		const base = { text, mine: new Set(), since: true, edits: [], stored: true };
		this.#bases.splice(this.#bases.findLastIndex(({ stored }) => stored) + 1, 0, base);
		for (const row of changesOf(text) ?? []) if (!this.#open.has(keyOfRow(row))) this.#open.set(keyOfRow(row), { base, mine: "" });
		if (now) this.seen(now);
	}

	/** What a person set on a clip where this page did not see it, in another window or before it loaded, is marked on the
	 * clip: `now` is the project as it is. */
	seen(now) {
		const are = marksIn(now);
		const were = new Map();
		for (const [key, one] of this.#open) {
			if (!are.has(key) || (one.mine && one.mine !== "place")) continue;
			if (!were.has(one.base)) were.set(one.base, marksIn(one.base.text));
			if (are.get(key).some((mark) => !were.get(one.base).get(key)?.includes(mark))) one.mine = "more";
		}
	}

	/**
	 * What there is to answer, as `changesOf(bytes)` lists what is different from a project (null when it can't), each
	 * with `mine`: the person changed it since, too. A clip with nothing different is no longer one to answer.
	 */
	rows(changesOf) {
		const rows = [];
		const there = new Set();
		this.#waits = [];
		for (const base of new Set([...this.#open.values()].map((one) => one.base))) {
			for (const row of changesOf(base.text) ?? []) {
				const key = keyOfRow(row);
				const one = this.#open.get(key);
				if (one?.base !== base) continue;
				// The person took it away, or said yes to the AI's note about it.
				if (row.asked === "kept") this.#kept.add(key);
				if ((row.how === "gone" && one.mine === "gone") || row.asked === "kept") continue;
				there.add(key);
				if (row.asked) this.#waits.push(key);
				else rows.push({ ...row, mine: one.mine === "place" ? row.fields.some(({ name }) => name === "start" || name === "track") : !!one.mine });
			}
		}
		// A new compound clip is the person's too when they did something in it: it would go with that.
		for (let more = true; more; ) {
			const inside = rows.find((row) => !row.mine && row.how === "new" && row.shows && this.#isTheirs(row.shows, rows));
			if (inside) inside.mine = true;
			more = !!inside;
		}
		const nothing = [...this.#open].filter(([key]) => !there.has(key));
		// What a person had made of one that is not in the list stays when the others go.
		for (const [key, { mine, theirs }] of nothing) if (theirs || (mine && mine !== "place")) this.#kept.add(key);
		this.#drop(nothing.map(([key]) => key));
		return rows;
	}

	/** Whether the person did something to a clip of this scene, or keeps one. */
	#isTheirs(scene, rows) {
		return rows.some((row) => row.scene === scene && row.mine) || [...this.#kept, ...this.#waits, ...this.#bases.flatMap(({ mine }) => [...mine])].some((key) => key.startsWith(`${scene}\n`));
	}

	/**
	 * What `review.back_all` needs to take back these rows, but for those that the person changed too: `[fields, text]`. The project is
	 * the one from before the first change that is still open, with the person's edits since. Clips that they had changed
	 * before the AI came to them again are as in `then`, a later one.
	 */
	all(rows) {
		const keep = new Set([...rows.filter((row) => row.mine).map(keyOfRow), ...this.#waits, ...this.#kept]);
		const fields = { keep: [...keep].map((key) => key.split("\n")).map(([scene, clip]) => ({ scene, clip })), back: rows.filter((row) => !row.mine).map(({ scene, clip }) => ({ scene, clip })) };
		const then = this.#bases.flatMap((base) => {
			const clips = [...this.#open].filter(([key, one]) => one.base === base && one.theirs && !keep.has(key)).map(([key]) => key.split("\n")).map(([scene, clip]) => ({ scene, clip }));
			return clips.length ? [`{"from":${decoder.decode(base.text)},"clips":${JSON.stringify(clips)}}`] : [];
		});
		return [fields, `{"from":${decoder.decode(this.#bases[0].text)},"edits":${JSON.stringify(this.#bases.flatMap(({ edits }) => edits))},"then":[${then}]}`];
	}

	/** The project this clip goes back to. */
	before = (row) => this.#open.get(keyOfRow(row))?.base.text;

	/** These are back, or `kept` as they are: what an AI does to them from now on begins with them as they are. */
	answered(keys, kept = false) {
		if (kept) for (const key of keys) this.#kept.add(key);
		this.#drop(keys);
	}

	#drop(keys) {
		for (const key of keys) {
			this.#open.delete(key);
			this.#bases.at(-1)?.mine.add(key);
		}
		if (!this.#open.size) {
			this.#bases = [];
			this.#kept.clear();
			return;
		}
		const used = new Set([...this.#open.values()].map((one) => one.base));
		const left = [];
		for (const [i, base] of this.#bases.entries()) {
			if (used.has(base) || i === this.#bases.length - 1) left.push(base);
			// What the person did after one that goes is still done on those before it.
			else left.at(-1)?.edits.push(...base.edits);
		}
		this.#bases = left;
	}

	/** All of it as text, and the list again from there. */
	written() {
		return JSON.stringify({
			v: FORMAT,
			bases: this.#bases.map(({ text, mine, since, edits }) => ({ text: decoder.decode(text), mine: [...mine], since, edits })),
			kept: [...this.#kept],
			open: [...this.#open].map(([key, { base, mine, theirs }]) => [key, this.#bases.indexOf(base), mine, !!theirs]),
		});
	}
	static read(text) {
		const list = new ChangeList();
		try {
			const { v, bases, open, kept } = JSON.parse(text);
			// The one of the version before has no edits: what they did stays all the same, as nothing tells of it.
			if (v !== FORMAT && v !== 1) return list;
			list.#bases = bases.map(({ text, mine, since, edits = [] }) => ({ text: encoder.encode(text), mine: new Set(mine), since, edits, stored: true }));
			list.#kept = new Set(kept ?? []);
			for (const [key, at, mine, theirs] of open) if (list.#bases[at]) list.#open.set(key, { base: list.#bases[at], mine, ...(theirs && { theirs }) });
			return list;
		} catch {
			return new ChangeList();
		}
	}
}
