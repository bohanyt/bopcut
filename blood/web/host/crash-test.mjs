// Turns a crash file into a Blood test:  node web/host/crash-test.mjs crash.json > core/crash_tests.blood
import { readFileSync } from "node:fs";
import { toBloodTest } from "./crash.js";

const file = process.argv[2];
if (!file) {
	console.error("usage: node crash-test.mjs CRASH.json > core/crash_tests.blood");
	process.exit(2);
}
process.stdout.write(toBloodTest(JSON.parse(readFileSync(file, "utf8"))));
