export const PANEL_CONFIG = {
	panels: {
		tools: 25,
		preview: 50,
		properties: 25,
		mainContent: 50,
		timeline: 50,
	},
	rightPanels: {
		preview: 32,
		tools: 50,
		timeline: 50,
	},
	/** Properties and preview side by side on top, assets and timeline below. */
	monitorPanels: {
		/** Height of the top row. */
		top: 55,
		/** Width of properties in the top row. */
		properties: 40,
		/** Width of assets in the bottom row. */
		assets: 30,
	},
} as const;
