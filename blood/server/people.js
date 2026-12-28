// What people did in the projects since a package learnt from it last: the steps of the writers that are no agents, as
// their texts, which hold what they replaced ("back"). They are in memory only: nothing is written for a step, and
// what a crash loses is not missed.

import { toText } from "../web/host/message.js";

/** Whether this writer is an agent: the seats of agents are named so (agents.js). */
export const isAgent = (writer) => /^agent(-|$)/.test(writer);

export class People {
	/** Of each project `{ steps, bytes }`, the oldest step first. */
	#by = new Map();

	/** The latest `most` steps of a project are held, or as many as have so many `bytes`. */
	constructor({ most = 500, bytes = 1 << 20 } = {}) {
		Object.assign(this, { most, bytes });
	}

	/** The projects somebody did something in. */
	get projects() {
		return [...this.#by.keys()];
	}

	has(project) {
		return this.#by.has(project);
	}

	add(project, writer, step) {
		if (isAgent(writer)) return;
		const held = this.#by.get(project) ?? { steps: [], bytes: 0 };
		this.#by.set(project, held);
		held.steps.push(step);
		held.bytes += step.length;
		while (held.steps.length > this.most || held.bytes > this.bytes) held.bytes -= held.steps.shift().length;
	}

	/** The steps, one in a line, or "". They are forgotten here. */
	take(project) {
		const { steps = [] } = this.#by.get(project) ?? {};
		this.#by.delete(project);
		return steps.map((step) => toText(step)).join("\n");
	}
}
