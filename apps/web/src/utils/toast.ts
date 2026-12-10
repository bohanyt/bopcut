import { toast } from "sonner";

/**
 * Closes a toast, also one shown earlier in this same task. sonner adds a toast on a timer but
 * applies a dismissal at once, so `toast.loading(..., { id })` followed by `toast.dismiss(id)` before
 * that timer dismisses nothing, and the loading toast (which never times out) stays on screen.
 * Dismissing one timer turn later lets the add land first.
 */
export function dismissToast(id: string | number): void {
	setTimeout(() => toast.dismiss(id));
}
