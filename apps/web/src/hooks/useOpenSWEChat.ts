"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { useState, useCallback, useEffect, useRef } from "react";
import type {
  TargetRepository,
  TaskPlan,
} from "@openswe/shared/open-swe/types";

export interface AgentState {
  targetRepository?: TargetRepository;
  taskPlan?: TaskPlan;
  branchName?: string;
  status: "idle" | "running" | "completed" | "error";
}

export interface UseOpenSWEChatOptions {
  id: string;
  initialMessages?: Array<{
    id: string;
    role: "user" | "assistant";
    parts: Array<{ type: string; text?: string }>;
  }>;
  targetRepository?: TargetRepository;
  model?: string;
  onAgentStateChange?: (state: AgentState) => void;
}

export function useOpenSWEChat({
  id,
  initialMessages,
  targetRepository,
  model,
  onAgentStateChange,
}: UseOpenSWEChatOptions) {
  const [agentState, setAgentState] = useState<AgentState>({
    targetRepository,
    status: "idle",
  });

  // Keep refs for values used in transport callback
  const targetRepositoryRef = useRef(targetRepository);
  const modelRef = useRef(model);

  useEffect(() => {
    targetRepositoryRef.current = targetRepository;
    modelRef.current = model;
  }, [targetRepository, model]);

  // Handle agent state updates
  const handleAgentStateUpdate = useCallback(
    (newState: Partial<AgentState>) => {
      setAgentState((prev) => {
        const updated = { ...prev, ...newState };
        onAgentStateChange?.(updated);
        return updated;
      });
    },
    [onAgentStateChange],
  );

  const chat = useChat({
    id,
    messages: initialMessages as any,
    generateId: () => crypto.randomUUID(),
    transport: new DefaultChatTransport({
      api: "/api/chat",
      prepareSendMessagesRequest(request) {
        const lastMessage = request.messages.at(-1);
        return {
          body: {
            id: request.id,
            message: lastMessage,
            targetRepository: targetRepositoryRef.current,
            config: {
              model: modelRef.current,
            },
          },
        };
      },
    }),
    onFinish: () => {
      handleAgentStateUpdate({ status: "completed" });
    },
    onError: () => {
      handleAgentStateUpdate({ status: "error" });
    },
  });

  // Update target repository in agent state when it changes
  useEffect(() => {
    if (targetRepository) {
      handleAgentStateUpdate({ targetRepository });
    }
  }, [targetRepository, handleAgentStateUpdate]);

  // Custom send message that includes required metadata
  const sendMessageWrapper = useCallback(
    (
      message:
        | string
        | { role: "user"; parts: Array<{ type: "text"; text: string }> },
    ) => {
      // Convert string to proper message format
      const messageContent =
        typeof message === "string"
          ? {
              role: "user" as const,
              parts: [{ type: "text" as const, text: message }],
            }
          : message;

      // Use the built-in sendMessage from useChat
      chat.sendMessage(messageContent);
    },
    [chat],
  );

  return {
    // Core chat functionality from useChat
    messages: chat.messages,
    setMessages: chat.setMessages,
    isLoading: chat.status === "streaming" || chat.status === "submitted",
    status: chat.status,
    stop: chat.stop,
    error: chat.error,

    // Custom send message
    sendMessage: sendMessageWrapper,

    // Agent-specific state
    agentState,
    setAgentState: handleAgentStateUpdate,
  };
}
