// Which program with an AI works here now, and what it did last in each project: for the sign in the header of the page.
// It is held in memory only.
//
//   present.met("mcp1", "Some app")                         a program said its name
//   present.begins("mcp1", "talk", "do", { ops })           it called in a project
//   present.did("mcp1", "talk", "do", { ops }, true)        and that is over
//   present.of("talk")                                      { ai: { name, at }, work: { name, at, what, done } }
//
// `what` is one of WHATS. `done` is true or false once a change went in or was refused, and not there for anything else.

const MOST = 200;
/** What a list of operations is about, by the first of them that says so. The rest is a change of the timeline. */
const WHATS = [
	["brief", /^brief\./],
	["script", /^script\.(?!read)/],
	["reads-script", /^script\.read$/],
	["looks", /^media\.look$/],
	["files", /^media\.(list|find|seen|read)$/],
	["words", /^(media\.words|text\.(read|heard)|moments\.)/],
	["notes", /^(review|notes?)\.(read|list)$/],
	["voice", /^sound\.speak$/],
	["export", /^export\./],
	["timeline", /^(read|check|packs|guide)$|\.(read|list|kinds|find)$/],
];

const plain = (name) => (typeof name === "string" ? name.replace(/\p{Cc}/gu, " ").trim().slice(0, 40) : "");

/** What a call does, in one word of WHATS, "guide" or "edits". */
export function whatOf(tool, args) {
	if (tool !== "do") return tool === "guide" ? "guide" : "timeline";
	const ops = Array.isArray(args?.ops) ? args.ops : args?.ops ? [args.ops] : [args];
	const all = ops.map((op) => WHATS.find(([, is]) => is.test(String(op?.do ?? "")))?.[0] ?? "edits");
	return all.includes("edits") ? "edits" : (all[0] ?? "timeline");
}

export class Present {
	#names = new Map();
	#work = new Map();
	#last = null;

	/** `tell(project)` lets the pages of a project know that there is something new, and `tell()` those of all. */
	constructor(tell = () => {}) {
		this.tell = tell;
	}

	#heard(who) {
		const isNew = !this.#last || Date.now() - this.#last.at > 60000 || this.#last.who !== who;
		this.#last = { who, name: this.#names.get(who) ?? "", at: Date.now() };
		return isNew;
	}

	/** What the program of `who` is called, or "". */
	name(who) {
		return this.#names.get(who) ?? "";
	}

	met(who, name) {
		const said = plain(name);
		const isNew = (this.#names.get(who) ?? "") !== said;
		this.#names.delete(who);
		if (said) this.#names.set(who, said);
		if (this.#names.size > MOST) this.#names.delete(this.#names.keys().next().value);
		if (this.#heard(who) || isNew) this.tell();
	}

	#set(who, project, what, done) {
		const isNew = this.#heard(who);
		if (!project) return void (isNew && this.tell());
		this.#work.delete(project);
		this.#work.set(project, { name: this.#names.get(who) ?? "", at: Date.now(), what, ...(done !== undefined && { done }) });
		if (this.#work.size > MOST) this.#work.delete(this.#work.keys().next().value);
		this.tell(project);
	}

	begins(who, project, tool, args) {
		this.#set(who, project, whatOf(tool, args));
	}

	did(who, project, tool, args, isDone) {
		const what = whatOf(tool, args);
		this.#set(who, project, what, what === "edits" ? isDone : undefined);
	}

	of(project) {
		const { name, at } = this.#last ?? {};
		return { ai: this.#last && { name, at }, work: this.#work.get(project) ?? null };
	}
}
