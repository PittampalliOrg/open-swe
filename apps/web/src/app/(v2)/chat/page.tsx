"use client";

import { DefaultView } from "@/components/v2/default-view";
import { DefaultViewAISDK } from "@/components/v2/default-view-ai-sdk";
import { useThreadsSWR } from "@/hooks/useThreadsSWR";
import { GitHubAppProvider, useGitHubAppProvider } from "@/providers/GitHubApp";
import { Toaster } from "@/components/ui/sonner";
import { Suspense, useEffect, useState } from "react";
import { MANAGER_GRAPH_ID } from "@openswe/shared/constants";
import { useAISDKMode } from "@/lib/feature-flags";
import type { Chat } from "@/lib/db/schema";

function ChatPageLangGraph() {
  const { currentInstallation } = useGitHubAppProvider();
  const { threads, isLoading: threadsLoading } = useThreadsSWR({
    assistantId: MANAGER_GRAPH_ID,
    currentInstallation,
  });

  if (!threads) {
    return <div>No threads</div>;
  }

  return (
    <DefaultView
      threads={threads}
      threadsLoading={threadsLoading}
    />
  );
}

function ChatPageAISDK() {
  const [chats, setChats] = useState<Chat[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    async function fetchChats() {
      try {
        const response = await fetch("/api/history");
        if (response.ok) {
          const data = await response.json();
          setChats(data);
        }
      } catch (error) {
        console.error("Failed to fetch chats:", error);
      } finally {
        setIsLoading(false);
      }
    }
    fetchChats();
  }, []);

  return (
    <DefaultViewAISDK
      chats={chats}
      chatsLoading={isLoading}
    />
  );
}

function ChatPageComponent() {
  const useAISDK = useAISDKMode();

  if (useAISDK) {
    return <ChatPageAISDK />;
  }

  return <ChatPageLangGraph />;
}

export default function ChatPage() {
  return (
    <GitHubAppProvider>
      <div className="bg-background h-screen">
        <Suspense>
          <Toaster />
          <ChatPageComponent />
        </Suspense>
      </div>
    </GitHubAppProvider>
  );
}
