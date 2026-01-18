import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "./index";
import {
  user,
  chat,
  message,
  agentState,
  stream,
  type User,
  type Chat,
  type DBMessage,
  type AgentState,
} from "./schema";

// User queries
export async function getUserById(id: string): Promise<User | null> {
  if (!db) return null;
  const [result] = await db.select().from(user).where(eq(user.id, id));
  return result ?? null;
}

export async function getUserByGithubId(
  githubId: string,
): Promise<User | null> {
  if (!db) return null;
  const [result] = await db
    .select()
    .from(user)
    .where(eq(user.githubId, githubId));
  return result ?? null;
}

export async function createUser(data: {
  email?: string;
  githubId?: string;
  githubLogin?: string;
  name?: string;
  image?: string;
}): Promise<User> {
  if (!db) throw new Error("Database not available");
  const [result] = await db.insert(user).values(data).returning();
  return result;
}

export async function updateUser(
  id: string,
  data: Partial<{
    email: string;
    githubLogin: string;
    name: string;
    image: string;
  }>,
): Promise<User | null> {
  if (!db) return null;
  const [result] = await db
    .update(user)
    .set(data)
    .where(eq(user.id, id))
    .returning();
  return result ?? null;
}

// Chat queries
export async function getChatById({
  id,
}: {
  id: string;
}): Promise<Chat | null> {
  if (!db) return null;
  const [result] = await db.select().from(chat).where(eq(chat.id, id));
  return result ?? null;
}

export async function getChatsByUserId(userId: string): Promise<Chat[]> {
  if (!db) return [];
  return db
    .select()
    .from(chat)
    .where(eq(chat.userId, userId))
    .orderBy(desc(chat.createdAt));
}

export async function saveChat(data: {
  id: string;
  userId: string;
  title: string;
  visibility?: "public" | "private";
}): Promise<Chat> {
  if (!db) throw new Error("Database not available");
  const [result] = await db
    .insert(chat)
    .values({
      id: data.id,
      userId: data.userId,
      title: data.title,
      visibility: data.visibility ?? "private",
      createdAt: new Date(),
    })
    .returning();
  return result;
}

export async function updateChatTitleById({
  chatId,
  title,
}: {
  chatId: string;
  title: string;
}): Promise<void> {
  if (!db) return;
  await db.update(chat).set({ title }).where(eq(chat.id, chatId));
}

export async function deleteChatById({
  id,
}: {
  id: string;
}): Promise<Chat | null> {
  if (!db) return null;
  // Delete messages first (foreign key constraint)
  await db.delete(message).where(eq(message.chatId, id));
  // Delete agent state
  await db.delete(agentState).where(eq(agentState.chatId, id));
  // Delete streams
  await db.delete(stream).where(eq(stream.chatId, id));
  // Delete chat
  const [result] = await db.delete(chat).where(eq(chat.id, id)).returning();
  return result ?? null;
}

// Message queries
export async function getMessagesByChatId({
  id,
}: {
  id: string;
}): Promise<DBMessage[]> {
  if (!db) return [];
  return db
    .select()
    .from(message)
    .where(eq(message.chatId, id))
    .orderBy(message.createdAt);
}

export async function saveMessages({
  messages: messagesToSave,
}: {
  messages: Array<{
    id: string;
    chatId: string;
    role: string;
    parts: unknown;
    attachments?: unknown;
    createdAt: Date;
  }>;
}): Promise<void> {
  if (!db || messagesToSave.length === 0) return;
  await db.insert(message).values(
    messagesToSave.map((m) => ({
      id: m.id,
      chatId: m.chatId,
      role: m.role,
      parts: m.parts,
      attachments: m.attachments ?? [],
      createdAt: m.createdAt,
    })),
  );
}

export async function updateMessage({
  id,
  parts,
}: {
  id: string;
  parts: unknown;
}): Promise<void> {
  if (!db) return;
  await db.update(message).set({ parts }).where(eq(message.id, id));
}

export async function getMessageCountByUserId({
  id,
  differenceInHours,
}: {
  id: string;
  differenceInHours: number;
}): Promise<number> {
  if (!db) return 0;
  const cutoffTime = new Date(Date.now() - differenceInHours * 60 * 60 * 1000);

  const result = await db
    .select({ count: sql<number>`count(*)` })
    .from(message)
    .innerJoin(chat, eq(message.chatId, chat.id))
    .where(
      and(eq(chat.userId, id), sql`${message.createdAt} >= ${cutoffTime}`),
    );

  return result[0]?.count ?? 0;
}

// Agent state queries
export async function getAgentStateByChatId(
  chatId: string,
): Promise<AgentState | null> {
  if (!db) return null;
  const [result] = await db
    .select()
    .from(agentState)
    .where(eq(agentState.chatId, chatId));
  return result ?? null;
}

export async function saveAgentState(data: {
  chatId: string;
  targetRepository?: unknown;
  taskPlan?: unknown;
  branchName?: string;
  sandboxSessionId?: string;
  status?: "idle" | "running" | "completed" | "error";
}): Promise<AgentState> {
  if (!db) throw new Error("Database not available");
  const [result] = await db
    .insert(agentState)
    .values({
      chatId: data.chatId,
      targetRepository: data.targetRepository,
      taskPlan: data.taskPlan,
      branchName: data.branchName,
      sandboxSessionId: data.sandboxSessionId,
      status: data.status ?? "idle",
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: agentState.chatId,
      set: {
        targetRepository: data.targetRepository,
        taskPlan: data.taskPlan,
        branchName: data.branchName,
        sandboxSessionId: data.sandboxSessionId,
        status: data.status,
        updatedAt: new Date(),
      },
    })
    .returning();
  return result;
}

// Stream queries
export async function createStreamId({
  streamId,
  chatId,
}: {
  streamId: string;
  chatId: string;
}): Promise<void> {
  if (!db) return;
  await db.insert(stream).values({
    id: streamId,
    chatId,
    createdAt: new Date(),
  });
}
