// Live sync of a project's timeline between the editor tabs on this machine (see src/sync/sync-route.ts).
import { handleSync } from "@/sync/sync-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ slug: string[] }> }) {
	return handleSync(req, (await params).slug);
}

export async function POST(req: Request, { params }: { params: Promise<{ slug: string[] }> }) {
	return handleSync(req, (await params).slug);
}
