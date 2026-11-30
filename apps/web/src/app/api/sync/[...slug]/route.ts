// Live sync of a project's timeline between the editor tabs on this machine (see src/sync/sync-route.ts).
import path from "node:path";
import { handleSync } from "@/sync/sync-route";

/** The agent workspace, as the agent routes resolve it: the live-sync stream also wakes tabs for agent work. */
const WORKSPACE = path.resolve(process.env.AGENT_WORKSPACE ?? path.join(process.cwd(), "..", "..", "workspace"));

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ slug: string[] }> }) {
	return handleSync(req, (await params).slug, WORKSPACE);
}

export async function POST(req: Request, { params }: { params: Promise<{ slug: string[] }> }) {
	return handleSync(req, (await params).slug);
}
