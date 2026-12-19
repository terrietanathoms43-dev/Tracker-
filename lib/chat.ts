import type { TaskActivityKind, TaskPriority } from "./constants";
import type { ChatQuote, ChatTags } from "./chat-tasks";
import type { HistoryItem } from "./tasks/types";

export type Room = {
  key: string;
  name: string;
  kind: "workspace" | "project" | "direct";
  image?: string | null;
  subtitle: string;
};

export type ChatSummary = {
  room: string;
  id: number;
  author: string;
  senderId: string;
  preview: string;
  sentAt: string;
  unread: number;
};

export type ChatTask = {
  id: string;
  title: string;
  status: string;
  projectId: string | null;
  project: string | null;
  due: string | null;
  priority: TaskPriority;
  dueTime?: string | null;
  assigned?: string[];
  editable?: boolean;
  canComment?: boolean;
  local?: boolean;
};

export type ChatComment = Pick<HistoryItem, "id" | "mentions" | "links" | "images"> & {
  author: string;
  resolved: boolean;
  waiting: boolean;
};

export type ChatMessage = {
  type: "message";
  id: number;
  senderId: string;
  author: string;
  image: string | null;
  body: string;
  sentAt: string;
  taskId: string | null;
  task: ChatTask | null;
  tags: ChatTags | null;
  quote: ChatQuote | null;
  comment: ChatComment | "unavailable" | null;
  converted: boolean;
  createdTask: ChatTask | null;
};

export type ChatActivity = {
  type: "activity";
  id: string;
  kind: TaskActivityKind;
  actorId: string;
  author: string;
  verb: string;
  title: string;
  href: string;
  sentAt: string;
};

export type ChatEntry = ChatMessage | ChatActivity;
export type Thread = { items: ChatEntry[]; more: boolean; activity: boolean };
export type ChatSnapshot = {
  userId: string;
  orgId: string;
  summaries: ChatSummary[];
  active: string | null;
  thread: Thread | null;
};
export const chatHref = (room: string) => "/chat?room=" + encodeURIComponent(room);
export const chatTaskHref = (room: string, taskId: string) => chatHref(room) + "&edit=" + encodeURIComponent(taskId);
export const roomTarget = (room: string) => room.slice(room.indexOf(":") + 1);
export const roomPattern = /^(workspace|(project|direct):[a-zA-Z0-9_-]{1,100})$/;
export const CHAT_PAGE = 40;
export const TRAY_PAGE = 24;

export function messageTime(iso: string, timezone: string) {
  return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: timezone });
}
