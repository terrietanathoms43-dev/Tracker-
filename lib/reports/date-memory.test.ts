import { describe, expect, it } from "vitest";
import { datesForReport, decodeReportDates, encodeReportDates, reportDateBucket, reportDateCookie, reportDateHref, resolveReportDates, selectionForTab, type ReportDateSelection } from "./date-memory";
const today = "2026-12-07"; // Monday
const month = { kind: "preset", preset: "month" } as const;
const daily = { kind: "cadence", cadence: "daily" } as const;
const weekdays = { kind: "cadence", cadence: "weekdays" } as const;
const custom = { kind: "custom", from: "2026-11-02", to: "2026-11-16" } as const;
describe("independent report date preferences", () => {
  it("restores Daily scope and Month activity independently in both directions", () => {
    expect(selectionForTab("scope", "leader", daily, month)).toEqual(month);
    expect(selectionForTab("leader", "scope", month, daily)).toEqual(daily);
    expect(selectionForTab("leader", "exec", month, custom)).toEqual(month);
    expect(selectionForTab("scope", "member", daily, null)).toEqual(month);
    expect(reportDateBucket("member")).toBe("activity");
  });
  it("remembers custom dates and both daily cadences without leaking into activity", () => {
    expect(resolveReportDates({}, "scope", today, weekdays)).toEqual(weekdays);
    expect(datesForReport(weekdays, today)).toEqual({from:"2026-12-04",to:today});
    expect(datesForReport(daily, today)).toEqual({from:"2026-12-06",to:today});
    expect(resolveReportDates({}, "leader", today, custom)).toEqual(custom);
    expect(decodeReportDates(encodeReportDates(daily), "activity")).toBeNull();
    expect(datesForReport(month, "2026-12-08")).toEqual({from:"2026-11-09",to:"2026-12-08"});
  });
  it("respects explicit links and preserves custom even when dates match a preset", () => {
    expect(resolveReportDates({cadence:"daily"}, "scope", today, weekdays)).toEqual(daily);
    expect(resolveReportDates({from:"2026-11-08",to:today}, "leader", today, custom)).toEqual(month);
    expect(resolveReportDates({from:"2026-11-08",to:today,custom:"1"}, "leader", today, month)).toEqual({kind:"custom",from:"2026-11-08",to:today});
    expect(resolveReportDates({from:"2026-12-01"}, "scope", today, daily)).toEqual({kind:"preset",preset:"week"});
    expect(reportDateHref("scope", "p1", weekdays, today)).toBe("/reports?cadence=weekdays&cut=scope&project=p1");
    expect(reportDateHref("leader", "p1", custom, today)).toBe("/reports?from=2026-11-02&to=2026-11-16&cut=leader&project=p1&custom=1");
  });
  it("validates stored preferences and separates users and workspaces", () => {
    for (const value of [month, daily, weekdays, custom] satisfies ReportDateSelection[]) expect(decodeReportDates(encodeReportDates(value), "scope")).toEqual(value);
    expect(decodeReportDates("bad", "scope")).toBeNull();
    expect(decodeReportDates(encodeReportDates({kind:"preset",preset:"ytd"}), "scope")).toBeNull();
    expect(decodeReportDates(encodeReportDates({kind:"custom",from:"2026-12-09",to:today}), "scope")).toBeNull();
    expect(new Set([reportDateCookie("u1","o1","scope"),reportDateCookie("u1","o1","activity"),reportDateCookie("u2","o1","scope"),reportDateCookie("u1","o2","scope")]).size).toBe(4);
  });
});
