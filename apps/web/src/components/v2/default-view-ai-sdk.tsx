"use client";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Archive, Settings, BookOpen } from "lucide-react";
import { useRouter } from "next/navigation";
import { TerminalInputAISDK } from "./terminal-input-ai-sdk";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../ui/tooltip";
import { ThemeToggle } from "../theme-toggle";
import { GitHubInstallationBanner } from "../github/installation-banner";
import { ApiKeyBanner } from "../api-key-banner";
import { IssuesRequiredBanner } from "../github/forked-repository-banner";
import { UserPopover } from "../user-popover";
import { OpenSWELogo } from "../icons/openswe-logo";
import NextLink from "next/link";
import type { Chat } from "@/lib/db/schema";

function OpenSettingsButton() {
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          asChild
          className="hover:bg-accent hover:text-accent-foreground size-6 rounded-md p-1 hover:cursor-pointer"
        >
          <NextLink href="/settings">
            <Settings className="size-4" />
          </NextLink>
        </TooltipTrigger>
        <TooltipContent side="bottom">Open Settings</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

const DOCUMENTATION_URL =
  "https://github.com/langchain-ai/open-swe/tree/main/apps/docs";

function OpenDocumentationButton() {
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          asChild
          className="hover:bg-accent hover:text-accent-foreground size-6 rounded-md p-1 hover:cursor-pointer"
        >
          <a
            href={DOCUMENTATION_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            <BookOpen className="size-4" />
          </a>
        </TooltipTrigger>
        <TooltipContent side="bottom">Open Documentation</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

interface DefaultViewAISDKProps {
  chats: Chat[];
  chatsLoading: boolean;
}

export function DefaultViewAISDK({
  chats,
  chatsLoading,
}: DefaultViewAISDKProps) {
  const router = useRouter();

  return (
    <div className="flex flex-1 flex-col">
      {/* Header */}
      <div className="border-border bg-card border-b px-4 py-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <OpenSWELogo
              width={120}
              height={18}
            />
            <span className="text-muted-foreground bg-muted rounded px-1.5 py-0.5 text-xs">
              AI SDK
            </span>
          </div>
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground text-xs">ready</span>
              <div className="h-1 w-1 rounded-full bg-green-500 dark:bg-green-600"></div>
            </div>
            <OpenDocumentationButton />
            <OpenSettingsButton />
            <ThemeToggle />
            <UserPopover />
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-4xl space-y-6 p-4">
          <GitHubInstallationBanner />
          <ApiKeyBanner />
          <IssuesRequiredBanner />

          {/* Terminal Chat Input */}
          <Card className="border-border bg-card border border-solid py-0">
            <CardContent className="p-4">
              <div className="space-y-3">
                <TerminalInputAISDK placeholder="Describe your coding task or ask a question..." />
              </div>
            </CardContent>
          </Card>

          {/* Recent Chats */}
          <div>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-foreground text-base font-semibold">
                Recent Chats
              </h2>
              <Button
                variant="outline"
                size="sm"
                className="border-border text-muted-foreground hover:text-foreground h-7 text-xs"
                onClick={() => router.push("/chat/threads")}
              >
                View All
              </Button>
            </div>

            {chatsLoading || chats.length > 0 ? (
              <div className="grid gap-3 md:grid-cols-2">
                {chatsLoading && chats.length === 0 && (
                  <>
                    <ChatCardLoading />
                    <ChatCardLoading />
                  </>
                )}
                {chats.slice(0, 4).map((chat) => (
                  <ChatCard
                    key={chat.id}
                    chat={chat}
                    onClick={() => router.push(`/chat/${chat.id}`)}
                  />
                ))}
              </div>
            ) : (
              <div className="flex items-center justify-center py-8">
                <span className="text-muted-foreground flex items-center gap-2">
                  <Archive className="size-4" />
                  <span className="text-sm">No chats found</span>
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function ChatCard({ chat, onClick }: { chat: Chat; onClick: () => void }) {
  return (
    <Card
      className="border-border hover:bg-muted/50 cursor-pointer transition-colors"
      onClick={onClick}
    >
      <CardContent className="p-4">
        <h3 className="text-foreground truncate text-sm font-medium">
          {chat.title}
        </h3>
        <p className="text-muted-foreground mt-1 text-xs">
          {new Date(chat.createdAt).toLocaleDateString()}
        </p>
      </CardContent>
    </Card>
  );
}

function ChatCardLoading() {
  return (
    <Card className="border-border">
      <CardContent className="p-4">
        <div className="bg-muted h-4 w-3/4 animate-pulse rounded" />
        <div className="bg-muted mt-2 h-3 w-1/4 animate-pulse rounded" />
      </CardContent>
    </Card>
  );
}
