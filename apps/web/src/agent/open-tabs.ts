// How many editor tabs (windows, devices) have the open project open, this one included: from the
// server's wake stream. 1 when only this tab has it, or while the stream is down.
import { create } from "zustand";

export const useOpenTabs = create<{ count: number }>(() => ({ count: 1 }));
