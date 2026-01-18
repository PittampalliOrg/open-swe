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
  try {
    return await dbSaveChat(data);
  } catch (error) {
    // Gracefully handle missing database - log but don't fail
    console.warn("Database not available, skipping chat save:", error);
    return null;
  }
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
  try {
    return await dbSaveMessages(data);
  } catch (error) {
    console.warn("Database not available, skipping messages save:", error);
    return null;
  }
}

export async function saveAgentStateAction(data: {
  chatId: string;
  targetRepository?: unknown;
  taskPlan?: unknown;
  branchName?: string;
  sandboxSessionId?: string;
  status?: "idle" | "running" | "completed" | "error";
}) {
  try {
    return await dbSaveAgentState(data);
  } catch (error) {
    console.warn("Database not available, skipping agent state save:", error);
    return null;
  }
}
