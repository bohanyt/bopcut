import { Component, Suspense, type ReactNode } from "react";

/**
 * Shows a guide drawing that loads on demand. The drawing is only a visual aid: nothing shows while it
 * loads, and if its code cannot load (offline, or a new version was deployed meanwhile) it is left
 * out instead of taking the preview down with it.
 */
export function LazyOverlay({ children }: { children: ReactNode }) {
	return (
		<SkipOnError>
			<Suspense fallback={null}>{children}</Suspense>
		</SkipOnError>
	);
}

class SkipOnError extends Component<{ children: ReactNode }, { failed: boolean }> {
	state = { failed: false };

	static getDerivedStateFromError() {
		return { failed: true };
	}

	componentDidCatch(error: unknown) {
		console.warn("A guide drawing could not be loaded:", error);
	}

	render() {
		return this.state.failed ? null : this.props.children;
	}
}
