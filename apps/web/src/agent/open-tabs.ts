// How many editor tabs (windows, devices) have the open project open, this one included: from the
// server's wake stream. 1 when only this tab has it, or while the stream is down.
//
// `viewOnly`: the project this tab only shows, because another tab or device edits it (one editor per
// project: see editing-client.ts). Null when this tab edits its project.
import { create } from "zustand";

export const useOpenTabs = create<{ count: number; viewOnly: string | null }>(() => ({ count: 1, viewOnly: null }));
