import { FolderKanban } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { ShowAllToggle } from "@/components/goals/show-all-toggle";
import { TabContentMotion } from "@/components/home/tab-motion";
import { ViewTabs } from "@/components/home/view-tabs";
import { ProjectCard } from "@/components/projects/project-parts";
import { ProjectDialog } from "@/components/projects/project-dialog";
import { ownerOptions } from "@/lib/dal/goals";
import { listProjects } from "@/lib/dal/projects";
import type { HomeTabConfig } from "@/lib/home-tabs";
import { canCreatePlanning, type Viewer } from "@/lib/permissions";
import { dayKey } from "@/lib/time";

// The Projects tab of /home: the workspace's projects with their goals and progress. Never narrowed by the project
// picker: this is where a project is chosen from.

/**
 * "Find the project": active projects first; completed and archived ones behind `?all=1` once there are any.
 * Leaders and admins get New project; everyone else reads.
 */
export async function ProjectsView({ viewer, showAll, tabsConfig }: { viewer: Viewer; showAll: boolean; tabsConfig: HomeTabConfig }) {
  const create = canCreatePlanning(viewer);
  // A workspace has a handful of projects: read them all once, so the toggle knows whether anything closed exists.
  const [projects, people] = await Promise.all([listProjects(viewer, { includeClosed: true }), create ? ownerOptions(viewer) : []]);
  const today = dayKey(new Date(), viewer.timezone);
  const closedCount = projects.filter((project) => project.status !== "active").length;
  const shown = showAll ? projects : projects.filter((project) => project.status === "active");
  const newProject = (variant: "default" | "outline") => (create ? <ProjectDialog people={people} viewerId={viewer.userId} variant={variant} /> : null);

  return (
    <>
      {/* The tab row is the top of the page (only Overview has a greeting above it): New project sits at its right
          end, and the line that explained the page sits under it, beside the closed-projects toggle. */}
      <ViewTabs active="projects" config={tabsConfig} aside={newProject("default")} />
      <TabContentMotion tab="projects">
        {/* First inside the content, not above the tab row: an absolutely placed first element makes the router scroll the page to it on arrival. */}
        <h1 className="sr-only">Projects</h1>
        <div className="-mt-1 mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p className="text-sm text-muted-foreground">The top of the funnel: each project holds goals, and the tasks that move them.</p>
          <div className="flex w-full items-center gap-3 sm:w-auto">
            {closedCount > 0 ? <ShowAllToggle path="/home?view=projects" checked={showAll} label="Show completed and archived" /> : null}
            {/* On a phone the tab row has no room for New project, so it sits here (view-tabs.tsx shows it from sm up). */}
            <div className="ml-auto sm:hidden">{newProject("default")}</div>
          </div>
        </div>
        {projects.length === 0 ? (
          <EmptyState
            icon={FolderKanban}
            title="No projects yet"
            description={create ? "A project holds goals and the tasks that move them. Create the first one, then add goals inside it." : "When a leader creates one, it shows up here with its progress."}
            action={newProject("outline")}
          />
        ) : shown.length === 0 ? (
          <EmptyState icon={FolderKanban} title="No active projects" description="Turn on Show completed and archived to see the rest." action={newProject("outline")} />
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {shown.map((project) => (
              <ProjectCard key={project.id} project={project} today={today} />
            ))}
          </ul>
        )}
      </TabContentMotion>
    </>
  );
}
