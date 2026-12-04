import { describe, expect, test } from "bun:test";
import { createEditLogger, diffEdits, type EditSnapshot } from "./edit-log";
import { summarizeEdits } from "./edits-summary";
const item = { id: "e", agentId: "a", name: "Clip", media: null, type: "video", track: "Utama", sceneId: "main", path: [] as string[], startTime: 0, duration: 3, trimStart: 0, trimEnd: 0, params: { "transform.positionX": 0 }, animations: {} };
const snap = (startTime: number): EditSnapshot => ({ projectId: "p", items: [{ ...item, startTime }] });
const wait = () => new Promise((resolve) => setTimeout(resolve, 900));
describe("edit log", () => {
 test("diff, additions, deletion, and project boundary", () => {
  expect(diffEdits(snap(0), snap(1)).map((x) => [x.field, x.from, x.to])).toEqual([["startTime", 0, 1]]);
  expect(diffEdits(snap(0), { projectId: "p", items: [] })[0].kind).toBe("delete");
  expect(diffEdits({ projectId: "p", items: [] }, { projectId: "p", items: [{ ...item, agentId: null }] })[0].kind).toBe("add");
  expect(diffEdits(snap(0), { ...snap(2), projectId: "other" })).toEqual([]);
 });
 test("a rename is logged; the (left) a split gives the part it keeps is not", () => {
  const named = (name: string): EditSnapshot => ({ projectId: "p", items: [{ ...item, name }] });
  expect(diffEdits(named("Clip"), named("Intro")).map((x) => [x.field, x.from, x.to])).toEqual([["name", "Clip", "Intro"]]);
  expect(diffEdits(named("Clip"), named("Clip (left)"))).toEqual([]);
 });
 test("coalesces previews and suppresses agent and undo", async () => {
  let current = snap(0); let preview = true; const sent: any[] = [];
  const logger = createEditLogger(() => current, () => preview, (lines) => sent.push(...lines));
  current = snap(1); logger.changed(); current = snap(2); logger.changed(); await wait(); expect(sent).toHaveLength(0);
  preview = false; logger.changed(); await wait(); expect(sent.map((x) => [x.from, x.to])).toEqual([[0, 2]]);
  logger.agent(() => { current = snap(5); logger.changed(); }); await wait();
  logger.agent(() => { current = snap(2); logger.changed(); }); await wait(); expect(sent).toHaveLength(1);
  current = snap(3); logger.changed(); current = snap(2); logger.changed(); await wait(); expect(sent).toHaveLength(1);
 });
 test("leaving logs the finished edit at once, also while another drag runs, and never the drag", async () => {
  let current = snap(0); let dragging = false; const sent: { from: unknown; to: unknown }[] = [];
  const logger = createEditLogger(() => current, () => dragging, (lines) => sent.push(...lines));
  // A finished edit, then a drag starts before it is logged: its preview is not in the timeline.
  current = snap(1); logger.changed(); dragging = true;
  logger.flush();
  expect(sent.map((x) => [x.from, x.to])).toEqual([[0, 1]]);
  // The drag ends and is kept: logged as its own edit.
  dragging = false; current = snap(4); logger.changed(); await wait();
  expect(sent.map((x) => [x.from, x.to])).toEqual([[0, 1], [1, 4]]);
 });
 test("aggregates counts, projects, median and threshold", () => {
  const lines = [diffEdits(snap(0), snap(1), "t1")[0], diffEdits(snap(1), snap(3), "t2")[0], { ...diffEdits(snap(3), snap(6), "t3")[0], projectId: "q" }];
  expect(summarizeEdits(lines)[0]).toMatchObject({ count: 3, projects: 2, medianDelta: 2, ruleCandidate: true });
  // One action that changes three items (one timestamp) is one edit, and edits of the user's own items do not make rules.
  expect(summarizeEdits(lines.map((line) => ({ ...line, t: "same" })))[0]).toMatchObject({ count: 3, ruleCandidate: false });
  expect(summarizeEdits(lines.map((line) => ({ ...line, agentMade: false })))[0]).toMatchObject({ count: 3, ruleCandidate: false });
  // The pattern comes from the agent-made edits; older lines without agentMade count by their agentId.
  const user = [1, 2, 3, 4].map((n) => ({ ...lines[0], t: `u${n}`, agentMade: false, from: 0, to: 100 }));
  expect(summarizeEdits([...lines, ...user])[0]).toMatchObject({ count: 7, medianDelta: 2, ruleCandidate: true });
  const legacy = lines.map(({ agentMade: _agentMade, ...line }) => ({ ...line, agentId: null }));
  expect(summarizeEdits(legacy as never)[0]).toMatchObject({ ruleCandidate: false });
 });
});
