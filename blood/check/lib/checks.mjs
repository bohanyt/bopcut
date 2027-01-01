/** Runs checks one by one and counts what failed. A failed check never stops the ones after it. */
export class Checks {
	count = 0;
	failed = 0;
	/** Called with the number of a failure, to keep what is on the screen. */
	seen = null;

	begin(subject) {
		console.log(`\n${subject}`);
	}

	/** A check fails when it throws. A text it returns is shown behind its name. */
	async run(what, run) {
		this.count++;
		try {
			const note = await run();
			console.log(`  ok    ${what}${note ? `  (${note})` : ""}`);
		} catch (error) {
			this.failed++;
			const [why, ...more] = String(error?.message ?? error).split("\n");
			const line = /subjects[\\/]([\w-]+\.mjs:\d+)/.exec(error?.stack)?.[1];
			console.log(`  FAIL  ${what}  (${why})${line ? `  at ${line}` : ""}`);
			// What the browser waited for, when a press came to nothing.
			for (const one of more.filter((one) => /^\s+- /.test(one)).slice(0, 8)) console.log(`          ${one.trim().slice(0, 220)}`);
			await this.seen?.(this.failed);
		}
	}

	/** Runs a whole subject. It fails as one check when it breaks off or takes too long. */
	async limit(seconds, run) {
		let timer;
		const late = new Promise((_, fail) => {
			timer = setTimeout(
				() => fail(Error(`took more than ${seconds} s`)),
				seconds * 1000,
			);
		});
		try {
			await Promise.race([run(), late]);
		} catch (error) {
			await this.run("the subject ran to its end", () => {
				throw error;
			});
		} finally {
			clearTimeout(timer);
		}
	}
}

export function equal(got, wanted, what) {
	if (got === wanted) return;
	const [a, b] = [got, wanted].map((value) =>
		JSON.stringify(value)?.slice(0, 80),
	);
	throw Error(`${what}: ${a}, expected ${b}`);
}

/** Compares two colours, [red, green, blue]. */
export function sameColor(got, wanted, what, off = 8) {
	if (got.some((v, i) => Math.abs(v - wanted[i]) > off))
		throw Error(`${what}: rgb ${got}, expected ${wanted}`);
}
