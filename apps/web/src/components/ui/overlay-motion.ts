/**
 * How menus and popovers appear and go: a short fade and grow from the side they open on (a select only
 * appears so: it closes at once). Kept short so a menu still feels instant; under reduced motion only the
 * fade is left (globals.css).
 */
export const MENU_MOTION =
	"data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:fade-in-0 data-[state=closed]:fade-out-0 data-[state=open]:zoom-in-95 data-[state=closed]:zoom-out-95 data-[side=bottom]:slide-in-from-top-1 data-[side=top]:slide-in-from-bottom-1 data-[side=left]:slide-in-from-right-1 data-[side=right]:slide-in-from-left-1 data-[state=open]:duration-[120ms] data-[state=closed]:duration-[80ms] ease-out";

/** A tooltip fades in after its delay; one shown at once (moving between tooltips, or on keyboard focus) and closing stay instant. */
export const TOOLTIP_MOTION =
	"data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0 data-[state=delayed-open]:zoom-in-95 data-[state=delayed-open]:duration-[120ms] ease-out";

/** A dialog and its overlay fade in and out; the dialog also grows a little. */
export const DIALOG_MOTION =
	"data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:fade-in-0 data-[state=closed]:fade-out-0 data-[state=open]:zoom-in-[0.98] data-[state=closed]:zoom-out-[0.98] data-[state=open]:duration-[160ms] data-[state=closed]:duration-[100ms] ease-out";

export const OVERLAY_MOTION =
	"data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:fade-in-0 data-[state=closed]:fade-out-0 data-[state=open]:duration-[160ms] data-[state=closed]:duration-[100ms]";
