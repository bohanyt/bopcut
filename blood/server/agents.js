// What an AI program outside does with the projects of this server. There are four calls, and both
// ways in (HTTP in agent-http.js, the Model Context Protocol in mcp.js) are these and no more:
//
//   read    the timeline in a few lines
//   do      a list of operations, run in order; it stops at the first refusal, with its reason
//   check   what is wrong, a line each with what to send
//   guide   a few lines on one topic (guides.js)
//
//   const agents = new Agents({ rooms });
//   const answer = await agents.tool("do", { ops: [{ do: "split", clip: "take", at: 3 }] }, "agent");
//   // { ok: true, project: "short", done: 1, results: [{ ok: true, do: "split", got: { left: "take", right: "a1" } }], text: "1 split: ok left=take right=a1" }
//
// An agent is a writer like a page: it has a seat (seat.js) at the project, makes steps in a module
// of its own, and the log takes them in its order. It can do what a message of a feature package
// does (contracts/features.md), undo and redo its own steps, and make a project. It can't send bare
// edits, and what a person set stays unless the message says `over`.
//
// An operation is answered when the log has answered its step. When the log refuses it, another
// writer was first: the operation is made again on what that writer left (so two agents never end
// with one id), a few times, and then the agent is told to read and send again.

import { directLink } from "./link.js";
import { loadGuides } from "./guides.js";
import { Refusal } from "./refusal.js";
import { Seat } from "./seat.js";

const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const SHAPES = { tall: [1080, 1920], wide: [1920, 1080], square: [1080, 1080] };
const NO_PROJECT = 'There is no project yet. Send do with {"ops":[{"do":"new","name":"My short","shape":"tall"}]}.';
const NO_OPS = 'Send "ops": a list of operations, as {"ops":[{"do":"split","clip":"a1","at":3}]}. guide lists them.';
const MOST_OPS = 200;
const decoder = new TextDecoder();

const no = (why, more) => ({ ok: false, ...more, why });
const tick = () => new Promise((resolve) => setImmediate(resolve));

/** What `promise` answers, or "late" when it takes longer than `wait` milliseconds. */
function within(promise, wait) {
	let timer;
	const late = new Promise((resolve) => {
		timer = setTimeout(resolve, wait, "late");
	});
	return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

function some(names, most = 20) {
	return names.length > most ? `${names.slice(0, most).join(", ")} and ${names.length - most} more` : names.join(", ");
}

/** The file of a project with nothing in it. Gaps on its main track close by themselves. */
export function emptyProject({ id, name, width, height, fps = 30, now = new Date().toISOString() }) {
	return JSON.stringify({
		version: 31,
		metadata: { id, name, duration: 0, createdAt: now, updatedAt: now },
		scenes: [
			{
				id: "s",
				name: "Main scene",
				isMain: true,
				tracks: { overlay: [], main: { id: "main", name: "Main", type: "video", elements: [], hidden: false, muted: false }, audio: [] },
				bookmarks: [],
				createdAt: now,
				updatedAt: now,
			},
		],
		currentSceneId: "s",
		settings: {
			fps: { numerator: fps, denominator: 1 },
			canvasSize: { width, height },
			background: { type: "color", color: "#000000" },
			ripplesMain: true,
		},
	});
}

/** A name as the name of a folder: small letters, digits and dashes. */
function folderName(name) {
	const plain = String(name)
		.normalize("NFKD")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 40)
		.replace(/-+$/, "");
	return plain || "project";
}

/** What an operation made, in a few words: `ok clip=take`, and what it read on the lines after. */
function said(result) {
	if (!result.ok) return result.why;
	const got = Object.entries(result.got ?? {}).map(([key, value]) => `${key}=${value}`);
	return ["ok", ...got].join(" ") + (result.text ? `\n${result.text}` : "");
}

export class Agents {
	/** How often an operation was made again because the log had refused its step. */
	again = 0;

	#places = new Map();
	/** What the feature packages say about themselves, by name. */
	#said = new Map();
	#sweep = null;

	/**
	 * `rooms` are the projects (room.js). `makeHost()` answers a host for one agent at one project;
	 * `guides` the texts of `guide`. Times are in milliseconds: an agent that sent nothing for
	 * `idleAfter` leaves its project (and comes back by itself), and a step the log does not answer
	 * within `settleWithin` is told as waiting. `tries`: how often an operation is made in all when
	 * the log refuses it. `now()` is the date and time every operation is told, as "now": the module
	 * has no clock.
	 */
	constructor({
		rooms,
		makeHost = rooms.writerHost ?? rooms.makeHost,
		guides = loadGuides(),
		idleAfter = 600000,
		settleWithin = 8000,
		tries = 3,
		now = () => new Date().toISOString(),
	}) {
		this.rooms = rooms;
		this.makeHost = makeHost;
		this.guides = guides;
		this.idleAfter = idleAfter;
		this.settleWithin = settleWithin;
		this.tries = tries;
		this.now = now;
		if (idleAfter) {
			this.#sweep = setInterval(() => this.#letGo(), Math.min(idleAfter, 60000));
			this.#sweep.unref?.();
		}
	}

	/** How many agents have a seat now. */
	get size() {
		return this.#places.size;
	}

	/**
	 * One call of an agent named `who`. Never throws: an answer is `{ ok, text }`, or `{ ok: false,
	 * why }` with one line that says what to send instead.
	 */
	async tool(name, args = {}, who = "agent") {
		try {
			if (!args || typeof args !== "object" || Array.isArray(args)) return no(`Send what ${name} takes as an object, as {}.`);
			if (!NAME.test(who)) return no("The name of an agent is letters, digits and dashes, 32 at most.");
			if (name === "guide") {
				const guide = this.guides.get(args.topic);
				return guide.package ? this.#packageGuide(guide.package) : guide;
			}
			if (name === "read") return await this.#look("read", args, who);
			if (name === "check") return await this.#look("check", args, who);
			if (name === "do") return await this.#do(args, who);
			return no(`There is no "${name}". There are read, do, check and guide.`);
		} catch (error) {
			if (error?.name === "Refusal" || error?.name === "LinkError" || error?.kind) return no(error.message);
			return no(`The editor failed: ${error?.message ?? error}`);
		}
	}

	/**
	 * What a feature package says about itself: the text of its message `kinds`, asked once of a
	 * module with an empty project. The first word of a line is the operation's name.
	 */
	#packageGuide(name) {
		let text = this.#said.get(name);
		if (text === undefined) {
			const host = this.makeHost();
			try {
				const opened = host.open(emptyProject({ id: "guide", name: "Guide", width: 1920, height: 1080 }), { as: "alone" });
				if (opened.ok === false) return no(opened.why ?? `The editor could not ask "${name}".`);
				const answer = host.message(`${name}.kinds`, {});
				if (!answer.ok) return no(answer.why ?? `The editor has no guide for "${name}".`);
				text = `Send each as {"do":"${name}.NAME", and its fields}. NAME is the first word of a line:\n${decoder.decode(answer.text ?? new Uint8Array(0))}`;
			} finally {
				host.close?.();
			}
			this.#said.set(name, text);
		}
		return { ok: true, topic: name, text };
	}

	/** Lets every agent go. */
	close() {
		clearInterval(this.#sweep);
		for (const key of [...this.#places.keys()]) this.#drop(key);
	}

	// Which project

	async #project(args) {
		const all = await this.rooms.list();
		const id = args.project;
		if (id !== undefined && id !== null && id !== "") {
			if (all.includes(id)) return id;
			throw new Refusal("gone", all.length ? `There is no project "${id}". Send "project" with one of: ${some(all)}.` : NO_PROJECT);
		}
		if (all.length === 1) return all[0];
		throw new Refusal("call", all.length ? `There are ${all.length} projects. Send "project" with one of: ${some(all)}.` : NO_PROJECT);
	}

	async #new(op) {
		const { do: _, name = "Untitled", shape = "wide", width, height, fps = 30, ...more } = op;
		const unknown = Object.keys(more);
		if (unknown.length) return no(`"new" takes "name", "shape", "width", "height" and "fps", not "${unknown[0]}".`, { do: "new" });
		if (typeof name !== "string" || !name.trim() || name.length > 200) return no('"name" is the name of the project, as {"do":"new","name":"My short","shape":"tall"}.', { do: "new" });
		let size = SHAPES[shape];
		if (width !== undefined || height !== undefined) {
			const whole = (n) => Number.isInteger(n) && n >= 16 && n <= 8192;
			if (!whole(width) || !whole(height)) return no('"width" and "height" are whole numbers from 16 to 8192. Or send "shape": tall, wide or square.', { do: "new" });
			size = [width, height];
		}
		if (!size) return no('"shape" is tall, wide or square.', { do: "new" });
		if (!(typeof fps === "number" && fps >= 1 && fps <= 240 && Number.isInteger(fps))) return no('"fps" is a whole number from 1 to 240. Leave it out for 30.', { do: "new" });
		const taken = new Set(await this.rooms.list());
		const base = folderName(name);
		for (let n = 1; n < 1000; n += 1) {
			const id = n === 1 ? base : `${base}-${n}`;
			if (taken.has(id)) continue;
			try {
				await this.rooms.create(id, emptyProject({ id, name: name.trim(), width: size[0], height: size[1], fps }));
			} catch (error) {
				// Somebody made it in this moment: the next name is free.
				if (error?.kind === "taken") continue;
				throw error;
			}
			return { ok: true, do: "new", got: { project: id } };
		}
		return no("There are too many projects of this name. Send another \"name\".", { do: "new" });
	}

	// An agent's seat at a project

	#drop(key) {
		const place = this.#places.get(key);
		if (!place) return;
		this.#places.delete(key);
		place.seat.leave();
		place.host.dispose();
	}

	#letGo() {
		const now = Date.now();
		for (const [key, place] of this.#places) if (!place.busy && now - place.last > this.idleAfter) this.#drop(key);
	}

	/** Runs `work(place)` at the seat of `who` at the project `id`, after what `who` asked before. */
	async #at(id, who, work) {
		const key = `${id}\n${who}`;
		let place = this.#places.get(key);
		if (place?.seat.stopped) {
			this.#drop(key);
			place = null;
		}
		if (!place) {
			const tells = [];
			const host = this.makeHost();
			const seat = new Seat({
				host,
				link: directLink(this.rooms, id),
				writer: who === "agent" ? "agent" : `agent-${who}`,
				mode: "strict",
				onTell: (told) => tells.push(told),
			});
			place = { seat, host, tells, queue: Promise.resolve(), last: Date.now(), busy: 0, ready: null };
			place.ready = seat.join().then(
				() => null,
				(error) => error,
			);
			this.#places.set(key, place);
		}
		place.busy += 1;
		const turn = place.queue.then(async () => {
			const failed = await within(place.ready, this.settleWithin);
			if (failed) {
				// The reason the seat was told, as another server that has the project.
				const why = failed === "late" ? (place.tells.findLast((told) => told.why)?.why ?? "The project did not open in time. Call again.") : failed.message;
				throw Object.assign(new Refusal(failed.kind ?? "again", why), { letGo: true });
			}
			// The steps of the others that are on their way are here after this.
			await tick();
			return work(place);
		});
		place.queue = turn.catch(() => {});
		try {
			return await turn;
		} catch (error) {
			if (error?.letGo || place.seat.stopped) this.#drop(key);
			throw error;
		} finally {
			place.busy -= 1;
			place.last = Date.now();
		}
	}

	/** Waits for the log's answer to the seat's steps. Answers `{ refused, late }`. */
	async #answered(place) {
		const how = await within(
			place.seat.settled().then(() => "settled"),
			this.settleWithin,
		);
		return { refused: place.tells.find((told) => told.kind === "refused") ?? null, late: how === "late" };
	}

	// The calls

	async #look(what, args, who) {
		const id = await this.#project(args);
		return this.#at(id, who, ({ seat }) => {
			const answer = seat.message(`agent.${what}`, args.scene === undefined ? {} : { scene: args.scene });
			if (!answer.ok) return no(answer.why);
			const lines = answer.text ? decoder.decode(answer.text) : "";
			if (what === "check") return { ok: true, project: id, ...answer.got, text: lines || "Nothing is wrong." };
			return { ok: true, project: id, ...answer.got, text: `project ${id}\n${lines}` };
		});
	}

	async #do(args, who) {
		let ops = args.ops ?? args.op ?? null;
		if (typeof ops === "string") {
			try {
				ops = JSON.parse(ops);
			} catch {
				return no(NO_OPS);
			}
		}
		// One operation sent bare, as {"do":"split","clip":"a1","at":3}.
		if (ops === null && typeof args.do === "string") {
			const { project: _p, one: _o, label: _l, ...op } = args;
			ops = [op];
		}
		if (ops && !Array.isArray(ops)) ops = [ops];
		if (!ops?.length) return no(NO_OPS);
		if (ops.length > MOST_OPS) return no(`A list has at most ${MOST_OPS} operations. Send the first ${MOST_OPS}, then the rest.`);
		const results = [];
		let id = null;
		let rest = ops;
		if (ops[0]?.do === "new") {
			const made = await this.#new(ops[0]);
			results.push(made);
			if (!made.ok) return this.#told(results, ops.length, null);
			id = made.got.project;
			rest = ops.slice(1);
		}
		let late = false;
		if (rest.length) {
			try {
				id ??= await this.#project(args);
				late = await this.#at(id, who, (place) => this.#run(place, rest, args.one === true, results, args.label));
			} catch (error) {
				// What was done before this stays told.
				if (!results.length) throw error;
				results.push(no(error.message, { do: String(rest[0]?.do ?? "") }));
			}
		}
		return this.#told(results, ops.length, id, late);
	}

	#told(results, asked, id, late = false) {
		const lines = results.map((result, i) => `${i + 1} ${result.do}: ${said(result)}`);
		const failed = results.some((result) => !result.ok);
		if (failed && asked > 1) {
			const before = results.length > 1 ? `${results.length === 2 ? "1 is" : `1 to ${results.length - 1} are`} done. ` : "";
			const after = results.length < asked ? `${asked - results.length} after it ${asked - results.length === 1 ? "was" : "were"} not run.` : "";
			lines.push(`Stopped at ${results.length} of ${asked}. ${before}${after}`.trim());
		}
		if (late) lines.push("The editor has not stored this yet. It goes on trying; nothing is lost.");
		return {
			ok: !failed,
			...(id && { project: id }),
			done: results.filter((result) => result.ok).length,
			results: results.map(({ seq, ...result }) => result),
			text: lines.join("\n"),
		};
	}

	/** Runs `ops` at a seat and puts what each did in `results`. Answers whether the log is late. */
	async #run(place, ops, one, results, label) {
		const { seat, tells } = place;
		const start = results.length;
		const byLog = (refused, name) => {
			const hint = /main track/.test(refused.why) ? 'Send it again without "ripple".' : "Call read, then send it again.";
			return no(`The editor refused this (${refused.why}). Nothing changed. ${hint}`, { do: name });
		};
		if (one) {
			for (let attempt = 1; ; attempt += 1) {
				tells.length = 0;
				seat.begin(typeof label === "string" && label.trim() ? label.trim().slice(0, 80) : "Agent's edits");
				for (const op of ops) {
					const result = this.#send(seat, op, true);
					results.push(result);
					if (!result.ok) break;
				}
				const ended = seat.end();
				if (!ended.ok) {
					results.length = start;
					results.push(no(`The editor refused this (${ended.why}). Nothing changed. Call read, then send it again.`, { do: String(ops[0]?.do ?? "") }));
					return false;
				}
				if (!ended.seq) return false;
				const { refused, late } = await this.#answered(place);
				if (!refused) return late;
				// Another writer was first. All of the list is taken back: make it again on what is there now.
				results.length = start;
				if (attempt >= this.tries) {
					results.push(byLog(refused, String(ops[0]?.do ?? "")));
					return false;
				}
				this.again += 1;
			}
		}
		for (const op of ops) {
			let result;
			let late = false;
			for (let attempt = 1; ; attempt += 1) {
				tells.length = 0;
				result = this.#send(seat, op, false);
				if (!result.ok || !result.seq) break;
				const answered = await this.#answered(place);
				late = answered.late;
				if (!answered.refused) break;
				if (attempt >= this.tries) {
					result = byLog(answered.refused, result.do);
					break;
				}
				this.again += 1;
			}
			results.push(result);
			if (!result.ok) return false;
			if (late) return true;
		}
		return false;
	}

	/** One operation at a seat: `{ ok, do, seq, got, text }`, or `{ ok: false, do, why }`. */
	#send(seat, op, inOne) {
		if (!op || typeof op !== "object" || Array.isArray(op) || typeof op.do !== "string" || !op.do)
			return no('An operation is an object with "do", as {"do":"split","clip":"a1","at":3}.', { do: "?" });
		const { do: asked, ...fields } = op;
		// A name with a dash is the one with a line below: "resolve-note" is "resolve_note".
		const name = asked.replaceAll("-", "_");
		if (name === "undo" || name === "redo") {
			if (inOne) return no(`"${name}" can't be in a list with "one". Send it alone.`, { do: name });
			const answer = name === "undo" ? seat.undo() : seat.redo();
			if (!answer.ok) return no(`The editor refused this (${answer.why}): somebody changed it since. Leave it as it is.`, { do: name });
			if (!answer.seq) return no(`There is nothing to ${name}.`, { do: name });
			return { ok: true, do: name, seq: answer.seq, got: {} };
		}
		if (name === "new") return no('"new" is the first operation of a list, and there is one.', { do: name });
		const known = () => `The operations are: ${this.guides.operations.join(", ")}.`;
		if (!/^([a-z][a-z0-9]*\.)?\w+$/.test(name)) return no(`There is no operation "${name.slice(0, 40)}". ${known()}`, { do: name.slice(0, 40) });
		// The agents' own operations are told the date and time: the module has no clock. Another package
		// gets only what it names, and may refuse a field it does not know.
		const own = !name.includes(".") || name.startsWith("agent.");
		const answer = seat.message(name.includes(".") ? name : `agent.${name}`, own ? { ...fields, now: this.now() } : fields);
		if (answer.ok) return { ok: true, do: name, seq: answer.seq, got: answer.got ?? {}, ...(answer.text && { text: decoder.decode(answer.text) }) };
		if (answer.kind === "call" && answer.same) return no(`There is no operation "${name}". ${known()}`, { do: name });
		return no(answer.why ?? "The editor refused this.", { do: name });
	}
}
