import "server-only";
import { cookies } from "next/headers";
import { ACTIVITY_TYPES_COOKIE, parseActivityTypes, type ActivityType } from "./types";

/** The person's activity filter, from their cookie (lib/activity/types.ts): the default when they never chose. */
export async function readActivityTypes(): Promise<ActivityType[]> {
  const jar = await cookies();
  const raw = jar.get(ACTIVITY_TYPES_COOKIE)?.value;
  let value = raw;
  try {
    value = raw === undefined ? undefined : decodeURIComponent(raw);
  } catch {
    // Not URI-encoded: read as it is.
  }
  return parseActivityTypes(value);
}
