import type { InferSelectModel } from "drizzle-orm";
import {
  json,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

// User table - stores GitHub authenticated users
export const user = pgTable("User", {
  id: uuid("id").primaryKey().notNull().defaultRandom(),
  email: varchar("email", { length: 256 }),
  githubId: varchar("githubId", { length: 64 }),
  githubLogin: varchar("githubLogin", { length: 64 }),
  name: varchar("name", { length: 256 }),
  image: text("image"),
  createdAt: timestamp("createdAt").notNull().defaultNow(),
});

export type User = InferSelectModel<typeof user>;

// Chat replaces Thread - main conversation container
export const chat = pgTable("Chat", {
  id: uuid("id").primaryKey().notNull().defaultRandom(),
  createdAt: timestamp("createdAt").notNull().defaultNow(),
  title: text("title").notNull(),
  userId: uuid("userId")
    .notNull()
    .references(() => user.id),
  visibility: varchar("visibility", { enum: ["public", "private"] })
    .notNull()
    .default("private"),
});

export type Chat = InferSelectModel<typeof chat>;

// Message with parts (AI SDK format)
export const message = pgTable("Message", {
  id: uuid("id").primaryKey().notNull().defaultRandom(),
  chatId: uuid("chatId")
    .notNull()
    .references(() => chat.id),
  role: varchar("role").notNull(),
  parts: json("parts").notNull(),
  attachments: json("attachments").notNull().default([]),
  createdAt: timestamp("createdAt").notNull().defaultNow(),
});

export type DBMessage = InferSelectModel<typeof message>;

// Open SWE specific agent state - stores repository and task plan info
export const agentState = pgTable("AgentState", {
  chatId: uuid("chatId")
    .primaryKey()
    .references(() => chat.id),
  targetRepository: json("targetRepository"),
  taskPlan: json("taskPlan"),
  branchName: varchar("branchName", { length: 256 }),
  sandboxSessionId: varchar("sandboxSessionId", { length: 256 }),
  status: varchar("status", {
    enum: ["idle", "running", "completed", "error"],
  })
    .notNull()
    .default("idle"),
  updatedAt: timestamp("updatedAt").notNull().defaultNow(),
});

export type AgentState = InferSelectModel<typeof agentState>;

// Stream table for resumable streams (optional, for production use)
export const stream = pgTable("Stream", {
  id: uuid("id").primaryKey().notNull().defaultRandom(),
  chatId: uuid("chatId")
    .notNull()
    .references(() => chat.id),
  createdAt: timestamp("createdAt").notNull().defaultNow(),
});

export type Stream = InferSelectModel<typeof stream>;
