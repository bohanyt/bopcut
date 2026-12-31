// What the extension for a chat program runs (extension.js): the four calls over this process's input and output,
// each passed on to the editor of this person. It also starts while the editor is closed, says so then, and finds it
// again on another port.
//
//   node app/bridge.js --port 4870 --mark MARK      MARK: which data the editor has open (server/alone.js)

import { parseArgs } from "node:util";
import { mcp, remote, stdio } from "../server/mcp.js";
import { editorAt, HERE, PORTS } from "./place.js";

const { values } = parseArgs({ options: { port: { type: "string" }, mark: { type: "string" } } });
let port = Number(values.port);

/** Where the editor is now, or was last. */
async function find() {
	if (!(await editorAt(port, values.mark))) {
		const there = await Promise.all(PORTS.map((one) => editorAt(one, values.mark)));
		const at = there.findIndex(Boolean);
		if (at >= 0) port = PORTS[at];
	}
	const there = remote(`http://${HERE}:${port}`);
	there.met("", program);
	return there;
}
/** What the chat program calls itself. */
let program = "";

await stdio(mcp({ met: (_, name) => (program = name), tool: async (name, args, who) => (await find()).tool(name, args, who) }), { who: "chat" });
