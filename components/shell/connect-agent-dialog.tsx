"use client";

import { Copy, ExternalLink } from "lucide-react";
import { useRef } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";

const SKILL_URL = "https://github.com/terrietanathoms43-dev/Tracker-/blob/main/skills/trackwise/SKILL.md";

export function ConnectAgentDialog({ origin, onClose, restoreFocus }: { origin: string; onClose: () => void; restoreFocus: () => void }) {
  const promptField = useRef<HTMLTextAreaElement>(null);
  const prompt = `Read the Trackwise agent guide at ${SKILL_URL} and follow it when helping me use ${origin}.

Use my signed-in browser session if you have access. If you reach sign-in, ask me to sign in. Ask what I want to do before changing anything. If I ask you to install the guide as a skill, follow the setup instructions for your agent.`;

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(prompt);
      toast.success("Prompt copied");
    } catch {
      promptField.current?.focus();
      promptField.current?.select();
      toast.error("Couldn’t copy automatically. Copy the selected prompt.");
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-auto"
        onCloseAutoFocus={(event) => { event.preventDefault(); restoreFocus(); }}
      >
        <DialogHeader>
          <DialogTitle>Connect your agent</DialogTitle>
          <DialogDescription>Copy this prompt and paste it into Claude or another agent you use with Trackwise.</DialogDescription>
        </DialogHeader>
        <Textarea ref={promptField} aria-label="Trackwise agent prompt" value={prompt} readOnly className="max-h-64 resize-y text-sm" />
        <DialogFooter>
          <Button asChild variant="outline">
            <a href={SKILL_URL} target="_blank" rel="noreferrer">
              View guide on GitHub
              <ExternalLink aria-hidden />
            </a>
          </Button>
          <Button onClick={copyPrompt}>
            <Copy aria-hidden />
            Copy prompt
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
