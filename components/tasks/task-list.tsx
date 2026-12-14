import type { ComponentProps } from "react";
import { TaskGroupBlock } from "./task-group";
import { Root, Toolbar, Groups, Group, Section, Rows } from "./task-list-parts";

/** One public list family. The callable form serves small previews. */
export function TaskList(props: ComponentProps<typeof Rows>) { return <Rows {...props} />; }
TaskList.Root = Root;
TaskList.Toolbar = Toolbar;
TaskList.Groups = Groups;
TaskList.Group = Group;
TaskList.TaskGroup = TaskGroupBlock;
TaskList.Section = Section;
TaskList.Rows = Rows;
export type ListSections = "status" | "due" | "priority" | "updated" | "created";
