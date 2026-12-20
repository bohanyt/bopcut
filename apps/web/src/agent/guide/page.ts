// docs/agent/ops.md, written from the guide's cards and jobs.
import { JOBS } from "./jobs";
import { OP_CARDS, OP_NAMES } from "./ops";

const PAGES = { drafts: "drafts.md", workspace: "workspace.md", captions: "captions.md", compounds: "compounds.md", visuals: "visuals.md", notes: "notes.md", audio: "audio.md", models: "models.md" } as const;

/** docs/agent/ops.md: the same cards and jobs, for an agent that reads the repository (a test keeps the file so). */
export function opsPage(): string {
	const ops = OP_NAMES.map((name) => {
		const { does, fields, example, page } = OP_CARDS[name];
		return `### \`${name}\`\n\n${does}\n\n- Fields: ${fields}\n- More: [${page}](${PAGES[page]})\n\n\`\`\`json\n${JSON.stringify(example)}\n\`\`\``;
	});
	const jobs = Object.entries(JOBS).map(([name, { what, steps }]) => `### ${name}: ${what}\n\n${steps.map((step, i) => `${i + 1}. ${step}`).join("\n")}`);
	return [
		"# Agent guide: Draft ops and jobs",
		"Part of the [bopcut agent guide](../../AGENT.md): every draft op in a few lines with an example that runs, and the steps of the usual jobs. The MCP tool `guide` answers the same, one at a time. Written from `apps/web/src/agent/guide/`: change it there and run `bun apps/web/scripts/ops-page.ts`.",
		"## Jobs", ...jobs,
		"## Draft ops", ...ops,
	].join("\n\n") + "\n";
}
