// Turns a crash file into a Blood test that plays its calls in the compiler's VM:
//   node web/host/crash-test.mjs crash.json > core/crash_tests.blood
//   blood test core/crash_tests.blood --engine vm
// The test is for looking at one crash. Don't commit it: a crash file holds a person's project.
// `--forced` is for the checks, whose trap was made on purpose.
import { readFileSync } from "node:fs";
import { toBloodTest } from "./crash.js";

const [file, flag] = process.argv.slice(2);
if (!file) {
	console.error("usage: node crash-test.mjs CRASH.json [--forced] > core/crash_tests.blood");
	process.exit(2);
}
const crash = JSON.parse(readFileSync(file, "utf8"));
process.stdout.write(toBloodTest(crash, { forced: flag === "--forced" }));
