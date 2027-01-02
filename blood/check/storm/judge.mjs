// Follows the log of the steps with the text after each, and knows what an undo and a redo have to lead to: exactly
// the text that was there. That can only be said while nothing else happened in between that is still done: a step of
// another writer, or an undo out of the middle, makes what lies above it inexact, and it is not judged then.

/** The ids in `a#5` or `a#5-7`. */
function idsOf(named) {
	const [, writer, from, to = from] = /^(.*)#(\d+)(?:-(\d+))?$/.exec(named);
	return Array.from({ length: to - from + 1 }, (_, i) => `${writer}#${Number(from) + i}`);
}

export class Judge {
	/** What is done and not undone, the oldest first: `{ ids, before, after, exact }`. */
	done = [];
	/** What was undone last, the latest last. */
	undone = [];
	/** All steps, as `{ number, id, label, undo, redo }`. */
	steps = [];
	/** The first thing that was wrong: `[kind, why]`. */
	fault = null;
	judged = 0;

	/** `apart(one, other)` says where two texts differ, or "" when they mean the same. */
	constructor(apart) {
		this.apart = apart;
	}

	/** Begins with this text: nothing before it is known. */
	start(text) {
		this.done = [];
		this.undone = [];
		this.now = text;
	}

	took(number, step, text) {
		const id = `${step.writer}#${step.seq}`;
		const before = this.now;
		this.now = text;
		this.steps.push({ number, id, label: step.label, undo: step.undo, redo: step.redo, mode: step.mode, edits: step.edits });
		if (step.undo) this.#undid(id, step, before, text);
		else if (step.redo) this.#redid(id, step, before, text);
		else this.done.push({ ids: [id], before, after: text, exact: true });
	}

	#wrong(what, step, want, got) {
		const differs = this.apart(want, got);
		if (differs) this.fault ??= [`${what} leads to another state`, `"${step.label}" (${step[what]}): ${differs}`];
	}

	#undid(id, step, before, text) {
		const ids = new Set(idsOf(step.undo));
		const named = (entry) => entry.ids.some((one) => ids.has(one));
		const first = this.done.findIndex(named);
		if (first < 0) return;
		const above = this.done.slice(first);
		const taken = above.filter(named);
		const rest = above.filter((entry) => !named(entry));
		this.done = [...this.done.slice(0, first), ...rest.map((entry) => ({ ...entry, exact: false }))];
		const exact = !rest.length && taken.every((entry) => entry.exact) && taken.at(-1).after === before;
		if (exact) {
			this.judged += 1;
			if (text !== taken[0].before) this.#wrong("undo", step, taken[0].before, text);
		}
		this.undone.push({ ids: taken.flatMap((entry) => entry.ids).concat(id), before: text, after: before, exact });
	}

	#redid(id, step, before, text) {
		const ids = new Set(idsOf(step.redo));
		const at = this.undone.findLastIndex((entry) => entry.ids.some((one) => ids.has(one)));
		const entry = at < 0 ? null : this.undone.splice(at, 1)[0];
		const exact = !!entry?.exact && entry.before === before;
		if (exact) {
			this.judged += 1;
			if (text !== entry.after) this.#wrong("redo", step, entry.after, text);
		}
		this.done.push({ ids: [...(entry?.ids ?? []), id], before, after: text, exact: true });
	}
}
