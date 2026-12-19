"use client";

import { useState } from "react";
import { Eye } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { LIMITS } from "@/lib/limits";
import { formatTime } from "@/lib/recurrence";
import { formatDay } from "@/lib/time";

export type Preview = { title: string; description: string; dueDate?: string | null; dueTime?: string | null; messageId?: number };

export function ChatPreview({ preview, today, name, pending, close, confirm }: {
  preview: Preview; today: string; name: string; pending: boolean;
  close: () => void; confirm: (text: { title: string; description: string }) => void;
}) {
  const [title, setTitle] = useState(preview.title);
  const [description, setDescription] = useState(preview.description);
  return <Dialog open onOpenChange={(open) => { if (!open && !pending) close(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Review task</DialogTitle>
        <DialogDescription>Your chat stays private. Everyone in this workspace can see the task, including any text you keep below.</DialogDescription>
      </DialogHeader>
      <label className="grid gap-2 text-sm font-medium">Title
        <Input value={title} maxLength={LIMITS.taskTitle} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="grid gap-2 text-sm font-medium">Description
        <Textarea rows={5} className="max-h-[30dvh] font-normal" value={description} maxLength={LIMITS.taskDescription} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <p className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
        <Eye className="size-4 shrink-0" aria-hidden />
        <span>Assigned to you and {name}{preview.dueDate && " · " + formatDay(preview.dueDate, today)}{preview.dueTime && " · " + formatTime(preview.dueTime)}</span>
      </p>
      <DialogFooter>
        <Button variant="outline" disabled={pending} onClick={close}>Cancel</Button>
        <Button disabled={pending || !title.trim()} onClick={() => confirm({ title, description })}>
          {pending ? "Creating…" : preview.messageId ? "Create task" : "Send and create task"}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
