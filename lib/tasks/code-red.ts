import { canManagePlanning, type Viewer } from "@/lib/permissions";

// Code red (2026-12-01 log): a project-level incident mode. A leader or admin declares it on the project with a
// mode; flagged tasks (tasks.code_red, set by a leader or admin) are the critical work and rise to the top of My
// Work and the Active scope, while everything else in the project is greyed out. `flexible` only dims the rest;
// `strict` additionally refuses changes to unflagged tasks in the actions (canManagePlanning viewers — the people
// running the incident — are never frozen). Pure helpers, so the grouping and row styling are unit-testable.

export const CODE_RED_FROZEN_MESSAGE = "Code red is on for this project: only tasks flagged as code red can be worked on until it's lifted.";

type CodeRedBits = {
  /** tasks.code_red: the task is the critical work. */
  codeRed: boolean;
  /** The project's mode while under code red, else null. */
  projectCodeRedMode: "strict" | "flexible" | null;
};

/** The task belongs to a project under code red right now. */
export const inCodeRedProject = (task: CodeRedBits) => task.projectCodeRedMode !== null;

/** The task is flagged critical AND its project is under code red: what the top-of-list groups pick out. */
export const isCodeRedLive = (task: CodeRedBits) => task.codeRed && task.projectCodeRedMode !== null;

/** Other work in a code-red project greys out, in either mode. */
export const codeRedDimmed = (task: CodeRedBits) => task.projectCodeRedMode !== null && !task.codeRed;

/** Strict code red stops this viewer changing an unflagged task; leaders and admins keep working (they run the incident). */
export const codeRedFrozen = (task: CodeRedBits, viewer: Viewer) => task.projectCodeRedMode === "strict" && !task.codeRed && !canManagePlanning(viewer);
