"use server";

import {
  saveChat as dbSaveChat,
  saveMessages as dbSaveMessages,
  saveAgentState as dbSaveAgentState,
} from "@/lib/db/queries";

export async function saveChatAction(data: {
  id: string;
  userId: string;
  title: string;
  visibility?: "public" | "private";
}) {
  return dbSaveChat(data);
}

export async function saveMessagesAction(data: {
  messages: Array<{
    id: string;
    chatId: string;
    role: string;
    parts: unknown;
    attachments?: unknown;
    createdAt: Date;
  }>;
}) {
  return dbSaveMessages(data);
}

export async function saveAgentStateAction(data: {
  chatId: string;
  targetRepository?: unknown;
  taskPlan?: unknown;
  branchName?: string;
  sandboxSessionId?: string;
  status?: "idle" | "running" | "completed" | "error";
}) {
  return dbSaveAgentState(data);
}
