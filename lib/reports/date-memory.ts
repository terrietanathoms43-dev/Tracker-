import { z } from "zod";
import { parseReportCadence, parseReportRange, reportHref, type ReportCut, type ReportProject } from "./params";
import { cadenceRange, matchingPreset, presetRange, RANGE_PRESETS, SCOPE_CADENCES, SCOPE_PRESETS, type ReportRange } from "./range";

export type ReportDateBucket = "scope" | "activity";
const date = z.iso.date();
const selectionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("cadence"), cadence: z.enum(SCOPE_CADENCES) }),
  z.object({ kind: z.literal("preset"), preset: z.enum(RANGE_PRESETS) }),
  z.object({ kind: z.literal("custom"), from: date, to: date }),
]);
export type ReportDateSelection = z.infer<typeof selectionSchema>;
type Raw = Record<string, string | string[] | undefined>;
const one = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value;

/** All activity-bearing cuts share a range; the SOP-like Active scope has its own. */
export const reportDateBucket = (cut: ReportCut): ReportDateBucket => cut === "scope" ? "scope" : "activity";
export function reportDateCookie(userId: string, orgId: string, bucket: ReportDateBucket): string {
  return "trackwise.reportDates." + encodeURIComponent(userId) + "." + encodeURIComponent(orgId) + "." + bucket;
}
export function encodeReportDates(selection: ReportDateSelection): string {
  return encodeURIComponent(JSON.stringify(selection));
}
export function decodeReportDates(raw: string | undefined, bucket: ReportDateBucket): ReportDateSelection | null {
  if (!raw) return null;
  try {
    const parsed = selectionSchema.safeParse(JSON.parse(decodeURIComponent(raw)));
    if (!parsed.success) return null;
    const value = parsed.data;
    if (value.kind === "cadence" && bucket !== "scope") return null;
    if (value.kind === "preset" && bucket === "scope" && !(SCOPE_PRESETS as readonly string[]).includes(value.preset)) return null;
    if (value.kind === "custom" && value.from > value.to) return null;
    return value;
  } catch { return null; }
}

/** Explicit shared links always win over the local preference. Bare URLs restore the remembered selection. */
export function resolveReportDates(raw: Raw, cut: ReportCut, today: string, saved: ReportDateSelection | null): ReportDateSelection {
  const cadence = parseReportCadence(raw, cut);
  if (cadence !== null) return { kind: "cadence", cadence };
  const from = date.safeParse(one(raw.from));
  const to = date.safeParse(one(raw.to));
  if (from.success || to.success) {
    const range = parseReportRange(raw, today);
    const preset = one(raw.custom) === "1" ? null : matchingPreset(range, today, cut === "scope" ? SCOPE_PRESETS : RANGE_PRESETS);
    return preset ? { kind: "preset", preset } : { kind: "custom", ...range };
  }
  return saved ?? { kind: "preset", preset: "month" };
}

export function datesForReport(selection: ReportDateSelection, today: string): ReportRange {
  if (selection.kind === "cadence") return cadenceRange(selection.cadence, today);
  if (selection.kind === "preset") return presetRange(selection.preset, today);
  return { from: selection.from, to: selection.to };
}

/** Dates remain explicit/shareable. Remembered presets roll with today; custom dates stay fixed. */
export function reportDateHref(cut: ReportCut, project: ReportProject, selection: ReportDateSelection, today: string): string {
  const href = reportHref("/reports", selection.kind === "cadence" ? null : datesForReport(selection, today), { cut, project, cadence: selection.kind === "cadence" ? selection.cadence : null });
  return selection.kind === "custom" ? href + "&custom=1" : href;
}

export function selectionForTab(current: ReportCut, destination: ReportCut, selection: ReportDateSelection, remembered: ReportDateSelection | null): ReportDateSelection {
  return reportDateBucket(current) === reportDateBucket(destination) ? selection : remembered ?? { kind: "preset", preset: "month" };
}
