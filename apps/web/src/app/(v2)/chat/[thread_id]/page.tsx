"use client";

import { ThreadView } from "@/components/v2/thread-view";
import { ThreadViewAISDK } from "@/components/v2/thread-view-ai-sdk";
import { ThreadViewLoading } from "@/components/v2/thread-view-loading";
import { ThreadErrorCard } from "@/components/v2/thread-error-card";
import { useThreadMetadata } from "@/hooks/useThreadMetadata";
import { useThreadsSWR } from "@/hooks/useThreadsSWR";
import { useStream } from "@langchain/langgraph-sdk/react";
import { MANAGER_GRAPH_ID } from "@openswe/shared/constants";
import { ManagerGraphState } from "@openswe/shared/open-swe/manager/types";
import { useRouter } from "next/navigation";
import * as React from "react";
import { use, useEffect, useRef, useState } from "react";
import { Client, Thread } from "@langchain/langgraph-sdk";
import { useAISDKMode } from "@/lib/feature-flags";
import type { ThreadMetadata } from "@/components/v2/types";
import type { TargetRepository } from "@openswe/shared/open-swe/types";

async function fetchInitialThread(
  client: Client<ManagerGraphState>,
  threadId: string,
  reqCount = 0,
): Promise<Thread<ManagerGraphState> | null> {
  try {
    return await client.threads.get(threadId);
  } catch (e) {
    console.error("Failed to fetch thread", {
      requestCount: reqCount,
      error: e,
    });
    // Retry a max of 5 times
    if (reqCount < 5) {
      return fetchInitialThread(client, threadId, reqCount + 1);
    }
    return null;
  }
}

interface ThreadPageProps {
  thread_id: string;
}

// LangGraph-based thread view
function ThreadPageLangGraph({ threadId }: { threadId: string }) {
  const [initialFetchedThread, setInitialFetchedThread] =
    useState<Thread<ManagerGraphState> | null>(null);
  const router = useRouter();
  const stream = useStream<ManagerGraphState>({
    apiUrl: process.env.NEXT_PUBLIC_API_URL ?? "",
    assistantId: MANAGER_GRAPH_ID,
    threadId: threadId,
    reconnectOnMount: true,
    fetchStateHistory: false,
  });

  const { threads, isLoading: threadsLoading } = useThreadsSWR({
    assistantId: MANAGER_GRAPH_ID,
    disableOrgFiltering: true,
  });

  // Find the thread by ID
  const thread = threads.find((t) => t.thread_id === threadId);

  // We need a thread object for the hook, so use a dummy if not found
  const dummyThread = thread ||
    initialFetchedThread || {
      thread_id: threadId,
      values: {},
      status: "idle" as const,
      updated_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    };

  const { metadata: currentDisplayThread, statusError } = useThreadMetadata(
    dummyThread as any,
  );

  const handleBackToHome = () => {
    router.push("/chat");
  };

  const initialThreadFetched = useRef(false);
  useEffect(() => {
    if (!thread && !initialFetchedThread && !initialThreadFetched.current) {
      fetchInitialThread(stream.client as Client<ManagerGraphState>, threadId)
        .then(setInitialFetchedThread)
        .finally(() => (initialThreadFetched.current = true));
    }

    if (initialThreadFetched.current && initialFetchedThread && thread) {
      setInitialFetchedThread(null);
    }
  }, [threadId, thread, initialFetchedThread, stream.client]);

  if (statusError && "message" in statusError && "type" in statusError) {
    return (
      <ThreadErrorCard
        error={statusError}
        onGoBack={handleBackToHome}
      />
    );
  }

  if (
    (!thread || threadsLoading) &&
    (!initialFetchedThread || !initialThreadFetched.current)
  ) {
    return <ThreadViewLoading onBackToHome={handleBackToHome} />;
  }

  return (
    <ThreadView
      stream={stream}
      displayThread={currentDisplayThread}
      onBackToHome={handleBackToHome}
    />
  );
}

// AI SDK-based thread view
function ThreadPageAISDK({ threadId }: { threadId: string }) {
  const router = useRouter();
  const [displayThread, setDisplayThread] = useState<ThreadMetadata>({
    id: threadId,
    title: "Loading...",
    status: "idle",
    lastActivity: new Date().toISOString(),
    taskCount: 0,
    repository: "",
    branch: "",
  });
  const [targetRepository, setTargetRepository] = useState<
    TargetRepository | undefined
  >();
  const [isLoading, setIsLoading] = useState(true);

  const handleBackToHome = () => {
    router.push("/chat");
  };

  // Load chat metadata and initial message from session storage or API
  useEffect(() => {
    async function loadChatData() {
      try {
        // First check session storage for optimistic data
        const sessionData = sessionStorage.getItem(
          `ai-sdk:initial-message:${threadId}`,
        );
        if (sessionData) {
          const parsed = JSON.parse(sessionData);
          setDisplayThread((prev) => ({
            ...prev,
            title: parsed.message?.substring(0, 100) || prev.title,
          }));
          setTargetRepository(parsed.targetRepository);
        }

        // Then fetch from API for full data
        const response = await fetch(`/api/history?chatId=${threadId}`);
        if (response.ok) {
          const data = await response.json();
          if (data.chat) {
            const repoString = data.agentState?.targetRepository
              ? `${data.agentState.targetRepository.owner}/${data.agentState.targetRepository.repo}`
              : "";
            setDisplayThread({
              id: data.chat.id,
              title: data.chat.title,
              status: data.agentState?.status || "idle",
              lastActivity: data.chat.createdAt,
              taskCount: 0,
              repository: repoString,
              branch: data.agentState?.targetRepository?.branch || "",
            });
            if (data.agentState?.targetRepository) {
              setTargetRepository(data.agentState.targetRepository);
            }
          }
        }
      } catch (error) {
        console.error("Failed to load chat data:", error);
      } finally {
        setIsLoading(false);
      }
    }

    loadChatData();
  }, [threadId]);

  if (isLoading) {
    return <ThreadViewLoading onBackToHome={handleBackToHome} />;
  }

  return (
    <ThreadViewAISDK
      threadId={threadId}
      displayThread={displayThread}
      targetRepository={targetRepository}
      onBackToHome={handleBackToHome}
    />
  );
}

export default function ThreadPage({
  params,
}: {
  params: Promise<ThreadPageProps>;
}) {
  const { thread_id } = use(params);
  const useAISDK = useAISDKMode();

  return (
    <div className="bg-background fixed inset-0">
      {useAISDK ? (
        <ThreadPageAISDK threadId={thread_id} />
      ) : (
        <ThreadPageLangGraph threadId={thread_id} />
      )}
    </div>
  );
}
