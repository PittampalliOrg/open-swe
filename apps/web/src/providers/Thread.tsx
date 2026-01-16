import { validate } from "uuid";
import { Thread } from "@langchain/langgraph-sdk";
import {
  createContext,
  useContext,
  ReactNode,
  useCallback,
  useState,
  Dispatch,
  SetStateAction,
  useEffect,
  useMemo,
} from "react";
import { createClient } from "./client";
import { GraphState } from "@openswe/shared/open-swe/types";
import { useAuth } from "@/contexts/AuthContext";

interface ThreadContextType {
  threads: Thread<GraphState>[];
  setThreads: Dispatch<SetStateAction<Thread<GraphState>[]>>;
  threadsLoading: boolean;
  setThreadsLoading: Dispatch<SetStateAction<boolean>>;
  refreshThreads: () => Promise<void>;
  getThread: (threadId: string) => Promise<Thread<GraphState> | null>;
  recentlyUpdatedThreads: Set<string>;
  handleThreadClick: (
    thread: Thread<GraphState>,
    currentThreadId: string | null,
    setThreadId: (id: string) => void,
  ) => void;
}

const ThreadContext = createContext<ThreadContextType | undefined>(undefined);

function getThreadSearchMetadata(
  assistantId: string,
): { graph_id: string } | { assistant_id: string } {
  if (validate(assistantId)) {
    return { assistant_id: assistantId };
  } else {
    return { graph_id: assistantId };
  }
}

export function ThreadProvider({ children }: { children: ReactNode }) {
  const apiUrl: string | undefined = process.env.NEXT_PUBLIC_API_URL ?? "";
  const assistantId: string | undefined =
    process.env.NEXT_PUBLIC_ASSISTANT_ID ?? "";

  // Get auth state - when Keycloak is not enabled, this returns a default state
  const { isLoading: authLoading, token } = useAuth();

  const [threads, setThreads] = useState<Thread<GraphState>[]>([]);
  const [threadsLoading, setThreadsLoading] = useState(false);
  const [recentlyUpdatedThreads, setRecentlyUpdatedThreads] = useState<
    Set<string>
  >(new Set());

  // Create client that updates when token changes
  const client = useMemo(() => {
    if (!apiUrl) return null;
    return createClient(apiUrl, token);
  }, [apiUrl, token]); // Recreate client when token changes

  const getThread = useCallback(
    async (threadId: string): Promise<Thread<GraphState> | null> => {
      if (!client || !assistantId) return null;

      try {
        const thread = await client.threads.get<GraphState>(threadId);
        return thread;
      } catch (error) {
        console.error("Failed to fetch thread:", threadId, error);
        return null;
      }
    },
    [client, assistantId],
  );

  const refreshThreads = useCallback(async (): Promise<void> => {
    if (!client || !assistantId) return;

    setThreadsLoading(true);

    try {
      const searchParams = {
        limit: 100,
        metadata: getThreadSearchMetadata(assistantId),
      };

      let threadsResponse =
        await client.threads.search<GraphState>(searchParams);

      if (threadsResponse.length === 0) {
        const altMetadata = assistantId.includes("-")
          ? { assistant_id: assistantId }
          : { graph_id: assistantId };
        threadsResponse = await client.threads.search<GraphState>({
          limit: 100,
          metadata: altMetadata,
        });
      }

      threadsResponse.sort(
        (a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      );

      setThreads(threadsResponse);
    } catch (error) {
      console.error("Failed to fetch threads:", error);
    } finally {
      setThreadsLoading(false);
    }
  }, [client, assistantId]);

  // Wait for auth to be ready before fetching threads
  useEffect(() => {
    if (!authLoading && client) {
      refreshThreads();
    }
  }, [authLoading, client, refreshThreads]);

  const handleThreadClick = useCallback(
    (
      thread: Thread<GraphState>,
      currentThreadId: string | null,
      setThreadId: (id: string) => void,
    ) => {
      if (currentThreadId === thread.thread_id) return;

      setThreadId(thread.thread_id);
    },
    [],
  );

  const value = {
    threads,
    setThreads,
    threadsLoading,
    setThreadsLoading,
    refreshThreads,
    getThread,
    recentlyUpdatedThreads,
    handleThreadClick,
  };

  return (
    <ThreadContext.Provider value={value}>{children}</ThreadContext.Provider>
  );
}

export function useThreadsContext() {
  const context = useContext(ThreadContext);
  if (context === undefined) {
    throw new Error("useThreadsContext must be used within a ThreadProvider");
  }
  return context;
}
