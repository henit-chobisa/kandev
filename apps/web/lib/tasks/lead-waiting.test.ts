import { describe, expect, it } from "vitest";
import { leadWaitingOnCards, type LeadWaitingChild, type LeadWaitingTask } from "./lead-waiting";

const idle: LeadWaitingTask = { sessionState: "WAITING_FOR_INPUT" };
const live: LeadWaitingChild = { state: "IN_PROGRESS" };

describe("leadWaitingOnCards", () => {
  it.each<[string, LeadWaitingTask, LeadWaitingChild[], number | null]>([
    ["live child and no question", idle, [live, { state: "TODO" }], 2],
    [
      "all children terminal",
      idle,
      [{ state: "COMPLETED" }, { state: "FAILED" }, { state: "CANCELLED" }],
      null,
    ],
    ["archived child ignored", idle, [live, { state: "IN_PROGRESS", isArchived: true }], 1],
    ["pending question", { ...idle, hasPendingClarification: true }, [live], null],
    ["pending permission", { ...idle, hasPendingPermission: true }, [live], null],
    ["running turn", { sessionState: "RUNNING" }, [live], null],
    ["starting turn", { sessionState: "STARTING" }, [live], null],
    ["generating turn", { ...idle, foregroundActivity: "generating" }, [live], null],
    ["no children", idle, [], null],
  ])("%s", (_label, task, children, expected) => {
    expect(leadWaitingOnCards(task, children)).toBe(expected);
  });
});
