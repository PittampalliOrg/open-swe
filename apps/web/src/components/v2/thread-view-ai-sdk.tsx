"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ArrowLeft, GitBranch, Terminal, Clock } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ThreadSwitcher } from "./thread-switcher";
import type { ThreadMetadata } from "./types";
import { ThemeToggle } from "../theme-toggle";
import { cn } from "@/lib/utils";
import {
  StickyToBottomContent,
  ScrollToBottom,
} from "../../utils/scroll-utils";
import { ProgressBar } from "@/components/tasks/progress-bar";
import { TasksSidebar } from "@/components/tasks";
import { StickToBottom } from "use-stick-to-bottom";
import { useOpenSWEChat } from "@/hooks/useOpenSWEChat";
import type { TargetRepository } from "@openswe/shared/open-swe/types";
import { Textarea } from "@/components/ui/textarea";

interface ThreadViewAISDKProps {
  threadId: string;
  displayThread: ThreadMetadata;
  targetRepository?: TargetRepository;
  onBackToHome: () => void;
}

export function ThreadViewAISDK({
  threadId,
  displayThread,
  targetRepository,
  onBackToHome,
}: ThreadViewAISDKProps) {
  const [isTaskSidebarOpen, setIsTaskSidebarOpen] = useState(false);
  const [selectedTab, setSelectedTab] = useState<"agent">("agent");
  const [input, setInput] = useState("");

  const { messages, sendMessage, isLoading, stop, agentState, error } =
    useOpenSWEChat({
      id: threadId,
      targetRepository,
    });

  const getStatusDotColor = (status: string) => {
    switch (status) {
      case "running":
        return "bg-blue-500 dark:bg-blue-400";
      case "completed":
        return "bg-green-500 dark:bg-green-400";
      case "paused":
        return "bg-yellow-500 dark:bg-yellow-400";
      case "error":
        return "bg-red-500 dark:bg-red-400";
      default:
        return "bg-gray-500 dark:bg-gray-400";
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (input.trim()) {
      sendMessage(input.trim());
      setInput("");
    }
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      handleSubmit(e as unknown as React.FormEvent);
    }
  };

  return (
    <div className="bg-background flex h-screen flex-1 flex-col">
      {/* Header */}
      <div className="border-border bg-card absolute top-0 right-0 left-0 z-10 border-b px-4 py-2">
        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground hover:bg-muted hover:text-foreground h-6 w-6 p-0"
            onClick={onBackToHome}
          >
            <ArrowLeft className="h-3 w-3" />
          </Button>
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <div
              className={cn(
                "size-2 flex-shrink-0 rounded-full",
                getStatusDotColor(agentState.status),
              )}
            />
            <span className="text-muted-foreground max-w-[500px] truncate font-mono text-sm">
              {displayThread.title}
            </span>
            {displayThread.repository && (
              <>
                <span className="text-muted-foreground text-xs">•</span>
                <GitBranch className="text-muted-foreground h-3 w-3" />
                <span className="text-muted-foreground truncate text-xs">
                  {displayThread.repository}
                </span>
              </>
            )}
          </div>
          <ThreadSwitcher currentThread={displayThread} />
          <ThemeToggle />
        </div>
      </div>

      {/* Main Content */}
      <div className="flex w-full pt-12">
        {/* Left Side - Chat */}
        <div className="border-border flex w-1/2 flex-col border-r p-4">
          <StickToBottom
            className="flex-1"
            initial={true}
          >
            <StickyToBottomContent
              className="scrollbar-pretty-auto h-full"
              content={
                <div className="space-y-4 p-4">
                  {messages.map((message) => (
                    <div
                      key={message.id}
                      className={cn(
                        "rounded-lg p-4",
                        message.role === "user"
                          ? "ml-8 bg-blue-500/10"
                          : "bg-muted mr-8",
                      )}
                    >
                      <div className="text-muted-foreground mb-1 text-xs">
                        {message.role === "user" ? "You" : "Agent"}
                      </div>
                      <div className="text-sm whitespace-pre-wrap">
                        {message.parts
                          ?.filter(
                            (part): part is { type: "text"; text: string } =>
                              typeof part === "object" &&
                              part !== null &&
                              "type" in part &&
                              part.type === "text",
                          )
                          .map((part) => part.text)
                          .join("")}
                      </div>
                    </div>
                  ))}
                  {isLoading && (
                    <div className="text-muted-foreground flex items-center gap-2">
                      <div className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                      <span className="text-sm">Agent is working...</span>
                    </div>
                  )}
                  {error && (
                    <div className="rounded-lg bg-red-500/10 p-4 text-red-500">
                      Error: {error.message}
                    </div>
                  )}
                </div>
              }
              footer={
                <div className="absolute right-0 bottom-4 left-0 flex w-full justify-center">
                  <ScrollToBottom className="animate-in fade-in-0 zoom-in-95" />
                </div>
              }
            />
          </StickToBottom>

          {/* Input */}
          <form
            onSubmit={handleSubmit}
            className="mt-4"
          >
            <div className="border-border bg-muted rounded-md border p-2">
              <div className="mb-2 flex items-center gap-2">
                <Terminal className="text-muted-foreground h-4 w-4" />
                <span className="text-muted-foreground text-xs">
                  {targetRepository
                    ? `${targetRepository.owner}/${targetRepository.repo}`
                    : "No repository selected"}
                </span>
                {isLoading && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={stop}
                    className="ml-auto"
                  >
                    Stop
                  </Button>
                )}
              </div>
              <Textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyPress}
                placeholder="Describe what you want to do..."
                className="min-h-[80px] resize-none border-none bg-transparent p-0 text-sm focus-visible:ring-0"
                disabled={isLoading}
              />
              <div className="text-muted-foreground mt-2 text-xs">
                Press Cmd+Enter to send
              </div>
            </div>
          </form>
        </div>

        {/* Right Side - Agent Activity */}
        <div
          className="flex flex-1 flex-col px-4 pt-4"
          style={{ height: "calc(100vh - 3rem)" }}
        >
          <div className="min-h-0 flex-1">
            <Tabs
              defaultValue="agent"
              className="flex h-full w-full flex-col"
              value={selectedTab}
              onValueChange={(value) => setSelectedTab(value as "agent")}
            >
              <div className="flex flex-shrink-0 items-center gap-3">
                <TabsList className="bg-muted/70">
                  <TabsTrigger value="agent">Agent Activity</TabsTrigger>
                </TabsList>

                {agentState.taskPlan && (
                  <ProgressBar
                    taskPlan={agentState.taskPlan}
                    onOpenSidebar={() => setIsTaskSidebarOpen(true)}
                  />
                )}
              </div>

              <TabsContent
                value="agent"
                className="mb-2"
              >
                <Card className="border-border bg-card relative h-full p-0">
                  <CardContent className="h-full p-0">
                    <StickToBottom
                      className="absolute inset-0 h-full"
                      initial={true}
                    >
                      <StickyToBottomContent
                        className="scrollbar-pretty-auto h-full"
                        content={
                          <div className="p-4">
                            {/* Tool calls and agent activity would be rendered here */}
                            <div className="flex items-center justify-center gap-2 py-8">
                              <Clock className="text-muted-foreground size-4" />
                              <span className="text-muted-foreground text-sm">
                                {isLoading
                                  ? "Agent is processing..."
                                  : "Waiting for task"}
                              </span>
                            </div>
                          </div>
                        }
                        footer={
                          <div className="absolute right-0 bottom-4 left-0 flex w-full justify-center">
                            <ScrollToBottom className="animate-in fade-in-0 zoom-in-95" />
                          </div>
                        }
                      />
                    </StickToBottom>
                  </CardContent>
                </Card>
              </TabsContent>
            </Tabs>
          </div>
        </div>
      </div>

      {/* Task Sidebar */}
      {agentState.taskPlan && (
        <TasksSidebar
          isOpen={isTaskSidebarOpen}
          onClose={() => setIsTaskSidebarOpen(false)}
          taskPlan={agentState.taskPlan}
        />
      )}
    </div>
  );
}
