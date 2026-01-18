"use client";

import type React from "react";
import { v4 as uuidv4 } from "uuid";
import { useState } from "react";
import { Textarea } from "@/components/ui/textarea";
import { ArrowUp, Loader2 } from "lucide-react";
import { RepositoryBranchSelectors } from "../github/repo-branch-selectors";
import { Button } from "../ui/button";
import { useRouter } from "next/navigation";
import { useGitHubAppProvider } from "@/providers/GitHubApp";
import { toast } from "sonner";
import { DEFAULT_CONFIG_KEY, useConfigStore } from "@/hooks/useConfigStore";
import { hasApiKeySet } from "@/lib/api-keys";
import { useUser } from "@/hooks/useUser";
import { isAllowedUser } from "@openswe/shared/github/allowed-users";
import { repoHasIssuesEnabled } from "@/lib/repo-has-issues";
import {
  saveChatAction,
  saveMessagesAction,
  saveAgentStateAction,
} from "@/app/actions/chat";

interface TerminalInputAISDKProps {
  placeholder?: string;
  disabled?: boolean;
}

const API_KEY_REQUIRED_MESSAGE =
  "API key is required. Please add your API key(s) in settings.";

const MISSING_API_KEYS_TOAST_CONTENT = (
  <p>
    {API_KEY_REQUIRED_MESSAGE} Please add your API key(s) in{" "}
    <a
      className="text-blue-500 underline underline-offset-1 dark:text-blue-400"
      href="/settings?tab=api-keys"
    >
      settings
    </a>
  </p>
);

const MISSING_API_KEYS_TOAST_OPTIONS = {
  richColors: true,
  duration: 30_000,
  closeButton: true,
};

export function TerminalInputAISDK({
  placeholder = "Enter your command...",
  disabled = false,
}: TerminalInputAISDKProps) {
  const { push } = useRouter();
  const [message, setMessage] = useState("");
  const { getConfig } = useConfigStore();
  const { selectedRepository, repositories } = useGitHubAppProvider();
  const [loading, setLoading] = useState(false);
  const { user, isLoading: isUserLoading } = useUser();

  const handleSend = async () => {
    if (!selectedRepository) {
      toast.error("Please select a repository first", {
        richColors: true,
        closeButton: true,
      });
      return;
    }

    if (!user) {
      toast.error("User not found. Please sign in first", {
        richColors: true,
        closeButton: true,
      });
      return;
    }

    const defaultConfig = getConfig(DEFAULT_CONFIG_KEY);

    if (!isAllowedUser(user.login) && !hasApiKeySet(defaultConfig)) {
      toast.error(
        MISSING_API_KEYS_TOAST_CONTENT,
        MISSING_API_KEYS_TOAST_OPTIONS,
      );
      return;
    }

    const selectedRepo = repositories.find(
      (repo) =>
        repo.full_name ===
        `${selectedRepository.owner}/${selectedRepository.repo}`,
    );
    const issuesDisabled = selectedRepo && !repoHasIssuesEnabled(selectedRepo);
    if (issuesDisabled) {
      toast.error(
        "Open SWE requires issues to be enabled on the repository. Please enable issues on the repository to use Open SWE.",
        {
          richColors: true,
          closeButton: true,
          duration: 30_000,
        },
      );
      return;
    }

    setLoading(true);

    const trimmedMessage = message.trim();

    if (trimmedMessage.length > 0) {
      try {
        const newChatId = uuidv4();
        const messageId = uuidv4();

        // Save the chat to the database using server actions
        try {
          await saveChatAction({
            id: newChatId,
            userId: `github-${user.login}`,
            title: trimmedMessage.substring(0, 100),
          });

          // Save the initial message
          await saveMessagesAction({
            messages: [
              {
                id: messageId,
                chatId: newChatId,
                role: "user",
                parts: [{ type: "text", text: trimmedMessage }],
                createdAt: new Date(),
              },
            ],
          });

          // Save the agent state with target repository
          await saveAgentStateAction({
            chatId: newChatId,
            targetRepository: selectedRepository,
            status: "idle",
          });
        } catch (dbError) {
          // Log but don't fail - the database might not be set up yet
          console.warn("Failed to save to database:", dbError);
        }

        // Store the initial message for optimistic rendering
        try {
          const initialMessageData = {
            message: trimmedMessage,
            targetRepository: selectedRepository,
            timestamp: new Date().toISOString(),
          };
          sessionStorage.setItem(
            `ai-sdk:initial-message:${newChatId}`,
            JSON.stringify(initialMessageData),
          );
        } catch (error) {
          console.error(
            "Failed to store initial message in sessionStorage:",
            error,
          );
        }

        // Navigate to the chat page
        push(`/chat/${newChatId}`);
        setMessage("");
      } catch (e) {
        console.error("Error creating chat:", e);
        toast.error("Failed to create chat. Please try again.", {
          richColors: true,
          closeButton: true,
        });
      } finally {
        setLoading(false);
      }
    }
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <div className="border-border bg-muted hover:border-muted-foreground/50 hover:bg-muted/80 focus-within:border-muted-foreground/70 focus-within:bg-muted/80 focus-within:shadow-muted-foreground/20 rounded-md border p-2 font-mono text-xs transition-all duration-200 focus-within:shadow-md">
      <div className="text-foreground flex items-center gap-1">
        <div className="border-border bg-background/50 flex items-center gap-1 rounded-md border p-1 transition-colors duration-200">
          <span className="text-muted-foreground">open-swe</span>
          <span className="text-muted-foreground/70">@</span>
          <span className="text-muted-foreground">ai-sdk</span>
        </div>

        {/* Repository & Branch Selectors */}
        <RepositoryBranchSelectors />

        {/* Prompt */}
        <span className="text-muted-foreground">$</span>

        <Button
          onClick={handleSend}
          disabled={
            disabled || !message.trim() || !selectedRepository || isUserLoading
          }
          size="icon"
          variant="brand"
          className="ml-auto size-8 rounded-full border border-white/20 transition-all duration-200 hover:border-white/30 disabled:border-transparent"
        >
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <ArrowUp className="size-4" />
          )}
        </Button>
      </div>

      {/* Multiline Input */}
      <div className="my-2 flex gap-2">
        <Textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={handleKeyPress}
          placeholder={placeholder}
          disabled={disabled}
          className="text-foreground placeholder:text-muted-foreground focus:placeholder:text-muted-foreground/60 max-h-[50vh] min-h-[80px] flex-1 resize-none border-none bg-transparent p-0 font-mono text-xs shadow-none transition-all duration-200 focus-visible:ring-0 focus-visible:ring-offset-0"
          rows={6}
        />
      </div>

      {/* Help text */}
      <div className="text-muted-foreground mt-1 text-xs">
        Press Cmd+Enter to send
      </div>
    </div>
  );
}
