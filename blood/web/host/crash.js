// The file a trap leaves behind: which build, what the module recorded, and the journal. It stays on
// the person's computer. `toBloodTest` turns it into a test that plays the same calls in the
// compiler's VM, where a trap is shown with its place in the source:
//
//   node web/host/crash-test.mjs crash.json > core/crash_tests.blood
//   blood test core/crash_tests.blood --engine vm

import { toText } from "./message.js";

export const CRASH_FORMAT = 1;

/** `during` is the call that trapped, or null when the trap was in something else (drawing). */
export function makeCrash({ build, trap, message, journal, during, role }) {
	return {
		crash: CRASH_FORMAT,
		build,
		role,
		trap: trap ?? null,
		message,
		calls: journal.all().map((call) => toText(call.bytes)),
		during: during ? toText(during) : null,
	};
}

/** A Blood raw text that holds `text` whatever is in it. */
function rawText(text) {
	let hashes = 1;
	for (const run of text.matchAll(/"(#+)/g))
		hashes = Math.max(hashes, run[1].length + 1);
	const fence = "#".repeat(hashes);
	return `r${fence}"${text}"${fence}`;
}

/**
 * `forced`: the trap was made on purpose by a check, so the call that trapped passes in the VM, and
 * the test asks for that.
 */
export function toBloodTest(crash, { forced = false } = {}) {
	if (crash.crash !== CRASH_FORMAT)
		throw Error(`this crash file has format ${crash.crash}, ${CRASH_FORMAT} is read`);
	const trap = crash.trap
		? `kind ${crash.trap.kind}, expression ${crash.trap.expr}, ${crash.trap.fn || "no function name"}`
		: "no record";
	const lines = [
		"/// Made from a crash file by web/host/crash-test.mjs. Not for the repository.",
		`/// Build ${crash.build}. The module recorded: ${trap}.`,
		"namespace core",
		"",
		`test "the calls of the crash file" {`,
		"    let s = Session.new()",
		"    let calls: Vec<str> = [",
		...crash.calls.map((call) => `        ${rawText(call)},`),
		"    ]",
		"    for call in calls { let _ = s.call(call) }",
	];
	if (crash.during === null)
		lines.push(
			"    // The trap was outside these calls. This shows that they play, and where the project stood.",
			`    assert s.ask(r#"{"v":1,"do":"state"}"#).starts_with(r#"{"v":1,"ok":true"#)`,
		);
	else if (forced)
		lines.push(
			"    // A check made this call trap on purpose. Here it has to pass.",
			`    let said = s.ask(${rawText(crash.during)})`,
			`    assert said.starts_with(r#"{"v":1,"ok":true"#)`,
		);
	else
		lines.push(
			"    // This call trapped in the module. Here it traps at the same place, or the assert shows its answer.",
			`    let said = s.ask(${rawText(crash.during)})`,
			`    assert said == "it trapped in the module"`,
		);
	lines.push("}", "");
	return lines.join("\n");
}
