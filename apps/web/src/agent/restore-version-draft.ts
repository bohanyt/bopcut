// The draft op `restore-version`: the project goes back to one of its earlier versions, as one Undo step.
// It is the only op of its draft: it replaces every timeline, so there is nothing for another op to follow.
import { toast } from "sonner";
import { EditorCore } from "@/core";
import { localizeErrorDetail } from "@/i18n/error-details";
import { getBrowserTranslator } from "@/i18n/browser";
import { restoreVersion } from "@/project/versions";
import { errorText } from "./bridge-core";
import type { Draft, DraftOp } from "./draft";

type RestoreOp = Extract<DraftOp, { op: "restore-version" }>;

export const restoresVersion = (ops: readonly DraftOp[]): boolean => ops.some((op) => op?.op === "restore-version");

/** Runs the draft and answers its report (see applyDraft). */
export async function applyRestoreVersion({ draft, ops }: { draft: Draft; ops: DraftOp[] }): Promise<Record<string, unknown>> {
	const t = getBrowserTranslator();
	const name = draft.label ?? draft.rev;
	const op = ops.find((op): op is RestoreOp => op?.op === "restore-version");
	try {
		if (!op || ops.length !== 1) throw new Error("restore-version must be the only op of its draft");
		if (typeof op.id !== "string" || !op.id) throw new Error("restore-version needs the id of a version (list_versions)");
		const { changed, before, missing, saveError } = await restoreVersion({ editor: EditorCore.getInstance(), versionId: op.id, asAgent: true });
		if (!changed) {
			toast(t("versions.same"));
			return { ok: true, applied: true, saved: true, unchanged: true, results: [{ op: op.op, id: op.id, ok: true }] };
		}
		if (saveError) toast.error(t("agentToast.notSaved", { name }), { description: localizeErrorDetail(saveError, t) });
		else toast(t("agentToast.applied", { name }), { description: `${t("versions.restored")}. ${t("versions.restoredUndo")}` });
		return {
			applied: true, saved: !saveError, ...(saveError && { saveError }), ...(before && { versionBefore: before.id }),
			results: [{ op: op.op, id: op.id, ok: true, ...(missing.length && { missingMedia: missing }) }],
		};
	} catch (error) {
		const reason = errorText(error);
		toast.error(t("agentToast.notApplied", { name }), { description: localizeErrorDetail(reason, t) });
		return {
			ok: false, applied: false, error: reason,
			results: ops.map((op) => ({ op: op?.op, ok: false, ...(op?.op === "restore-version" ? { id: op.id, error: reason } : { skipped: true }) })),
		};
	}
}
