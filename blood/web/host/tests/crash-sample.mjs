// Writes the crash file of a trap forced on purpose:  node web/host/tests/crash-sample.mjs out/crash.json
// (CORE_WASM as for the tests.) run.sh turns it into a test and plays it in the VM.
import { writeFileSync } from "node:fs";
import { makeProject, rename } from "./made-up.mjs";
import { makeHost, trapNext } from "./setup.mjs";

const host = makeHost();
host.open(makeProject(4), { as: "writer", writer: "tab" });
host.run("One", [rename("c0", 'with "# in it')], "forced");
host.begin("Drag", "forced");
host.again([rename("c1", "dragged")]);
host.end();
host.undo("forced");
trapNext(host, 1);
const trapped = host.run("Trapped", [rename("c2", "trapped")], "forced");
if (!trapped.leftOut) throw Error(`no trap: ${JSON.stringify(trapped)}`);
writeFileSync(process.argv[2], JSON.stringify(host.lastCrash));
console.log(`crash file: build ${host.lastCrash.build.slice(0, 12)}, ${host.lastCrash.calls.length} calls, the module recorded ${JSON.stringify(host.lastCrash.trap)}`);
