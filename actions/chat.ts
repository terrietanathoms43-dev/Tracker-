"use server";

import { z } from "zod";
import { db } from "@/db";
import { GuardError, ok, runAction } from "@/lib/action-result";
import { markChatRead, postChat, resolveRoom, tagsForPost } from "@/lib/dal/chat";
import { chatPost, chatScope, chatViewer } from "@/lib/dal/chat-tasks";

const message = chatPost.safeExtend(chatScope.shape);
const read = chatScope.extend({ lastId: z.number().int().positive() });

export async function sendMessage(input: z.input<typeof message>) {
  return runAction("chat.send", message, input, async (data) => {
    const viewer = await chatViewer(data);
    const tags = await tagsForPost(viewer, data.room, data.body);
    if (tags.makeTask) throw new GuardError("conflict", "Send this with Make a task.");
    const sent = await db.transaction(async (tx) => {
      const room = await resolveRoom(viewer, data.room, tx);
      return postChat(tx, viewer, room, data, tags);
    });
    return ok(sent);
  });
}

export async function readConversation(input: z.input<typeof read>) {
  return runAction("chat.read", read, input, async (data) => {
    const viewer = await chatViewer(data);
    await db.transaction(async (tx) => {
      const room = await resolveRoom(viewer, data.room, tx);
      await markChatRead(tx, viewer, room, data.room, data.lastId);
    });
    return ok(undefined);
  });
}
