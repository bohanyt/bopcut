// The icon near the clock on Windows, and a message when the start went wrong: tray.ps1 in a PowerShell without a
// window. Nothing is compiled and nothing is installed for it.

import { spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./tray.ps1", import.meta.url));
const POWERSHELL = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const indonesian = /^id\b/i.test(Intl.DateTimeFormat().resolvedOptions().locale);
const WORDS = indonesian ? { open: "Buka editor", log: "Catatan", stop: "Berhenti" } : { open: "Open the editor", log: "Log", stop: "Stop" };

function run(told) {
	const child = spawn(POWERSHELL, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", SCRIPT], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
	child.stdin.on("error", () => {});
	// It reads one line: Windows PowerShell takes its input in the system's own letters, so none but plain ones are sent.
	child.stdin.write(`${JSON.stringify(told).replace(/[^\x20-\x7e]/g, (letter) => `\\u${letter.charCodeAt(0).toString(16).padStart(4, "0")}`)}\n`);
	child.stderr.setEncoding("utf8").on("data", (text) => console.log(`icon: ${text.trim()}`));
	return child;
}

/**
 * Shows the icon for as long as this process runs. `stop()` is called when the person stops the editor there. Answers
 * whether it is shown; false also comes later, when the icon goes away without a word.
 */
export function showIcon({ url, log, stop }) {
	return new Promise((done) => {
		const child = run({ url, log, ...WORDS });
		let asked = false;
		createInterface({ input: child.stdout }).on("line", (line) => {
			if (line.trim() !== "stop") return;
			asked = true;
			done(true);
			stop();
		});
		child.on("error", () => done(false));
		child.on("close", () => done(asked));
	});
}

/** Says in a box of Windows what went wrong, and waits until it was read. */
export function showTrouble(text) {
	return new Promise((done) => {
		const child = run({ trouble: text });
		child.on("error", done);
		child.on("close", done);
	});
}
