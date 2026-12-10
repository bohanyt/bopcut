import { toast } from "sonner";

/**
 * Closes a toast, also one shown a moment ago. sonner adds a toast on a timer but applies a dismissal
 * at once, so `toast.loading(..., { id })` followed by `toast.dismiss(id)` before that timer dismisses
 * nothing: the toast stays its full time, and a loading one (which never times out) stays for good.
 * Dismissing a few milliseconds later lets the add land first, also when the browser holds that timer
 * back 4 ms (a timer set from inside a chain of timers).
 */
export function dismissToast(id: string | number): void {
	setTimeout(() => toast.dismiss(id), 10);
}
