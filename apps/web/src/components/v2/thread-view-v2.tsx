"use client";

import { v4 as uuidv4 } from "uuid";
import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  ArrowLeft,
  Bot,
  User,
  Terminal,
  Globe,
  Search,
  CheckCircle,
  Circle,
  Loader2,
  ArrowUp,
  Copy,
  CopyCheck,
  AlertCircle,
  ShieldCheck,
  ShieldX,
  GitBranch,
  Clock,
  PanelLeftClose,
  List,
} from "lucide-react";
import { ThreadSwitcher } from "./thread-switcher";
import { ThreadMetadata } from "./types";
import { useStream } from "@langchain/langgraph-sdk/react";
import { Message } from "@langchain/langgraph-sdk";
import { ThemeToggle } from "../theme-toggle";
import {
  coerceMessageLikeToMessage,
  HumanMessage,
} from "@langchain/core/messages";
import { DO_NOT_RENDER_ID_PREFIX } from "@openswe/shared/constants";
import { cn } from "@/lib/utils";
import { StickToBottom } from "use-stick-to-bottom";
import {
  StickyToBottomContent,
  ScrollToBottom,
} from "../../utils/scroll-utils";
import { Textarea } from "../ui/textarea";
import { TooltipIconButton } from "../ui/tooltip-icon-button";
import { AnimatePresence, motion } from "framer-motion";
import { BasicMarkdownText } from "../thread/markdown-text";
import { HumanMessage as HumanMessageSDK } from "@langchain/langgraph-sdk";
import { getMessageContentString } from "@openswe/shared/messages";
import { useUser } from "@/hooks/useUser";
import { isAIMessageSDK, isToolMessageSDK } from "@/lib/langchain-messages";
import { CollapsibleAlert } from "./collapsible-alert";
import { ErrorState } from "./types";
import { TokenUsage } from "./token-usage";
import { CacheMetrics, ModelTokenData } from "@openswe/shared/open-swe/types";

// V2 DeepAgent state type - uses Record<string, unknown> base for LangGraph SDK compatibility
type DeepAgentState = Record<string, unknown> & {
  messages: Message[];
  todos?: Array<{
    content: string;
    status: "pending" | "in_progress" | "completed";
  }>;
  files?: Record<string, string>;
  tokenData?: ModelTokenData[] | CacheMetrics[];
};

interface ThreadViewV2Props {
  stream: ReturnType<typeof useStream<DeepAgentState>>;
  displayThread: ThreadMetadata;
  onBackToHome: () => void;
}

function MessageCopyButton({ content }: { content: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = (e: React.MouseEvent<HTMLButtonElement, MouseEvent>) => {
    e.stopPropagation();
    navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <TooltipIconButton
      onClick={(e) => handleCopy(e)}
      variant="ghost"
      tooltip="Copy content"
      className="size-6 p-1"
    >
      <AnimatePresence
        mode="wait"
        initial={false}
      >
        {copied ? (
          <motion.div
            key="check"
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            transition={{ duration: 0.15 }}
          >
            <CopyCheck className="h-3 w-3 text-green-500" />
          </motion.div>
        ) : (
          <motion.div
            key="copy"
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            transition={{ duration: 0.15 }}
          >
            <Copy className="h-3 w-3" />
          </motion.div>
        )}
      </AnimatePresence>
    </TooltipIconButton>
  );
}

function LoadingDots() {
  return (
    <div className="text-foreground flex items-center space-x-1 overflow-x-hidden text-sm">
      <style jsx>{`
        @keyframes dotBounce {
          0%,
          80%,
          100% {
            transform: scale(0.8);
            opacity: 0.5;
          }
          40% {
            transform: scale(1.2);
            opacity: 1;
          }
        }
        .dot-bounce {
          animation: dotBounce 1.4s infinite ease-in-out;
        }
      `}</style>
      <div className="flex space-x-1">
        <div
          className="dot-bounce h-1 w-1 rounded-full bg-current"
          style={{ animationDelay: "0ms" }}
        />
        <div
          className="dot-bounce h-1 w-1 rounded-full bg-current"
          style={{ animationDelay: "200ms" }}
        />
        <div
          className="dot-bounce h-1 w-1 rounded-full bg-current"
          style={{ animationDelay: "400ms" }}
        />
      </div>
    </div>
  );
}

// Get icon for tool type
function getToolIcon(toolName: string) {
  switch (toolName) {
    case "executeBash":
    case "execute_bash":
      return <Terminal className="h-4 w-4" />;
    case "webSearch":
    case "web_search":
      return <Search className="h-4 w-4" />;
    case "httpRequest":
    case "http_request":
      return <Globe className="h-4 w-4" />;
    default:
      return <Terminal className="h-4 w-4" />;
  }
}

// Format tool call for display
function formatToolCall(toolCall: any): { title: string; content: string } {
  const name = toolCall.name || "unknown";
  const args = toolCall.args || {};

  switch (name) {
    case "executeBash":
    case "execute_bash":
      return {
        title: args.command || "Bash Command",
        content: JSON.stringify(args, null, 2),
      };
    case "webSearch":
    case "web_search":
      return {
        title: args.query || "Web Search",
        content: JSON.stringify(args, null, 2),
      };
    case "httpRequest":
    case "http_request":
      return {
        title: `${args.method || "GET"} ${args.url || "HTTP Request"}`,
        content: JSON.stringify(args, null, 2),
      };
    default:
      return {
        title: name,
        content: JSON.stringify(args, null, 2),
      };
  }
}

// Tool call component
function ToolCallCard({ toolCall }: { toolCall: any }) {
  const [expanded, setExpanded] = useState(false);
  const { title, content } = formatToolCall(toolCall);

  return (
    <div className="border-border bg-muted/50 rounded-lg border p-3">
      <div
        className="flex cursor-pointer items-center gap-2"
        onClick={() => setExpanded(!expanded)}
      >
        <div className="text-muted-foreground">
          {getToolIcon(toolCall.name)}
        </div>
        <span className="flex-1 truncate text-sm font-medium">{title}</span>
        <span className="text-muted-foreground text-xs">
          {expanded ? "▼" : "▶"}
        </span>
      </div>
      {expanded && (
        <div className="mt-2">
          <pre className="bg-background overflow-x-auto rounded p-2 text-xs">
            {content}
          </pre>
        </div>
      )}
    </div>
  );
}

// Tool result component
function ToolResultCard({ message }: { message: Message }) {
  const [expanded, setExpanded] = useState(false);
  const content = message.content
    ? getMessageContentString(message.content)
    : "";
  const isError = content.toLowerCase().includes("error");
  const truncatedContent =
    content.length > 200 ? content.slice(0, 200) + "..." : content;

  return (
    <div
      className={cn(
        "border-border rounded-lg border p-3",
        isError
          ? "bg-red-50 dark:bg-red-950/20"
          : "bg-green-50 dark:bg-green-950/20",
      )}
    >
      <div
        className="flex cursor-pointer items-center gap-2"
        onClick={() => setExpanded(!expanded)}
      >
        {isError ? (
          <AlertCircle className="h-4 w-4 text-red-500" />
        ) : (
          <CheckCircle className="h-4 w-4 text-green-500" />
        )}
        <span className="text-sm font-medium">
          {isError ? "Error" : "Result"}
        </span>
        <span className="text-muted-foreground text-xs">
          {expanded ? "▼" : "▶"}
        </span>
      </div>
      <div className="mt-2">
        <pre className="bg-background overflow-x-auto rounded p-2 text-xs whitespace-pre-wrap">
          {expanded ? content : truncatedContent}
        </pre>
      </div>
    </div>
  );
}

// Todos progress bar for header
function TodosProgressBar({
  todos,
  onOpenSidebar,
}: {
  todos: DeepAgentState["todos"];
  onOpenSidebar: () => void;
}) {
  if (!todos || todos.length === 0) return null;

  const completed = todos.filter((t) => t.status === "completed").length;
  const total = todos.length;
  const progressPercentage = (completed / total) * 100;

  return (
    <div className="dark:bg-muted flex w-full items-center gap-3 overflow-hidden rounded-lg bg-gray-50 px-3 py-1.5">
      <span className="text-xs font-medium text-gray-700 dark:text-gray-200">
        Tasks
      </span>
      <span className="text-xs text-gray-600 dark:text-gray-300">
        {completed} of {total}
      </span>
      <div className="flex h-2 flex-1 gap-[1px] overflow-hidden rounded-sm bg-gray-100 dark:bg-gray-700">
        {todos.map((todo, i) => (
          <div
            key={i}
            className={cn(
              "flex-1 transition-colors",
              todo.status === "completed" &&
                "bg-green-500/90 dark:bg-green-400/80",
              todo.status === "in_progress" &&
                "animate-pulse bg-blue-400 dark:bg-blue-500",
              todo.status === "pending" && "bg-gray-200 dark:bg-gray-600",
            )}
          />
        ))}
      </div>
      <span className="text-xs text-gray-500 dark:text-gray-400">
        {Math.round(progressPercentage)}%
      </span>
      <Button
        variant="outline"
        size="sm"
        onClick={onOpenSidebar}
        className="hover:bg-muted/80 hover:border-muted-foreground/50 h-6 text-xs"
      >
        <List className="size-3" />
        <span className="hidden sm:inline">Tasks</span>
      </Button>
    </div>
  );
}

// Tasks Sidebar for V2
function TodosSidebar({
  isOpen,
  onClose,
  todos,
}: {
  isOpen: boolean;
  onClose: () => void;
  todos: DeepAgentState["todos"];
}) {
  if (!todos || todos.length === 0) return null;

  const completed = todos.filter((t) => t.status === "completed").length;
  const total = todos.length;

  return (
    <div
      className={cn(
        "dark:bg-background fixed top-0 right-0 z-10 h-screen bg-white shadow-lg transition-all duration-300",
        isOpen ? "w-80 md:w-xl" : "w-0 overflow-hidden border-l-0",
      )}
    >
      <div
        className={cn(
          "flex h-full flex-col transition-opacity duration-300",
          isOpen ? "opacity-100 delay-150" : "opacity-0",
        )}
        style={{ minWidth: isOpen ? "320px" : "0" }}
      >
        {/* Header */}
        <div className="border-b border-gray-200 p-4 dark:border-gray-700">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
              Tasks
            </h2>
            <Button
              variant="ghost"
              size="sm"
              onClick={onClose}
              className="h-8 w-8 p-0 hover:bg-gray-100 dark:hover:bg-gray-700/50"
            >
              <PanelLeftClose className="h-4 w-4" />
            </Button>
          </div>
          <div className="text-sm text-gray-600 dark:text-gray-300">
            {completed} of {total} completed
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4">
          <div className="space-y-3">
            {todos.map((todo, i) => {
              const state = todo.status;
              return (
                <div
                  key={i}
                  className={cn(
                    "rounded-lg border p-3",
                    state === "in_progress" &&
                      "border-blue-200 bg-blue-50 dark:border-blue-800/50 dark:bg-blue-950/20",
                    state === "completed" &&
                      "border-green-200/80 bg-green-50/60 dark:border-green-800/30 dark:bg-green-950/15",
                    state === "pending" &&
                      "bg-muted dark:bg-muted border-gray-200 dark:border-gray-700",
                  )}
                >
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 flex-shrink-0">
                      {state === "completed" ? (
                        <CheckCircle className="h-4 w-4 text-green-500 dark:text-green-400/80" />
                      ) : state === "in_progress" ? (
                        <Loader2 className="h-4 w-4 animate-spin text-blue-500" />
                      ) : (
                        <Circle className="h-4 w-4 text-gray-400 dark:text-gray-500" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <span
                          className={cn(
                            "text-sm leading-relaxed text-gray-900 dark:text-gray-100",
                            state === "completed" && "line-through opacity-70",
                          )}
                        >
                          {todo.content}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between">
                        <span className="text-xs text-gray-500 dark:text-gray-400">
                          Task #{i + 1}
                        </span>
                        <span
                          className={cn(
                            "rounded-full px-2 py-1 text-xs",
                            state === "completed" &&
                              "bg-green-100/70 text-green-600 dark:bg-green-900/20 dark:text-green-300/90",
                            state === "in_progress" &&
                              "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300",
                            state === "pending" &&
                              "bg-muted dark:bg-muted text-gray-700 dark:text-gray-300",
                          )}
                        >
                          {state === "completed"
                            ? "Completed"
                            : state === "in_progress"
                              ? "In Progress"
                              : "Pending"}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

// Interrupt value type from V2 agent post-model-hook
interface InterruptValue {
  command: string;
  args: Record<string, unknown>;
  approval_key: string;
}

// Approval card for interrupted operations
function ApprovalCard({
  interrupt,
  onApprove,
  onReject,
  isSubmitting,
}: {
  interrupt: InterruptValue;
  onApprove: () => void;
  onReject: () => void;
  isSubmitting: boolean;
}) {
  return (
    <div className="rounded-lg border-2 border-amber-300 bg-amber-50 p-4 dark:border-amber-700 dark:bg-amber-950/20">
      <div className="flex items-start gap-3">
        <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-900/50">
          <ShieldCheck className="h-5 w-5 text-amber-600 dark:text-amber-400" />
        </div>
        <div className="flex-1">
          <h3 className="font-semibold text-amber-800 dark:text-amber-200">
            Approval Required
          </h3>
          <p className="text-muted-foreground mt-1 text-sm">
            The agent wants to execute the following operation:
          </p>
          <div className="mt-3 space-y-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-amber-700 dark:text-amber-300">
                Command:
              </span>
              <code className="bg-background rounded px-2 py-1 font-mono text-xs">
                {interrupt.command}
              </code>
            </div>
            {Object.keys(interrupt.args).length > 0 && (
              <div>
                <span className="text-xs font-medium text-amber-700 dark:text-amber-300">
                  Arguments:
                </span>
                <pre className="bg-background mt-1 overflow-x-auto rounded p-2 text-xs">
                  {JSON.stringify(interrupt.args, null, 2)}
                </pre>
              </div>
            )}
          </div>
          <div className="mt-4 flex gap-2">
            <Button
              onClick={onApprove}
              disabled={isSubmitting}
              size="sm"
              className="bg-green-600 hover:bg-green-700"
            >
              {isSubmitting ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <ShieldCheck className="mr-2 h-4 w-4" />
              )}
              Approve
            </Button>
            <Button
              onClick={onReject}
              disabled={isSubmitting}
              variant="outline"
              size="sm"
              className="border-red-300 text-red-600 hover:bg-red-50 dark:border-red-700 dark:text-red-400 dark:hover:bg-red-950/30"
            >
              <ShieldX className="mr-2 h-4 w-4" />
              Reject
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

// Helper to get status color
function getStatusColor(status: string): string {
  switch (status) {
    case "running":
      return "bg-blue-500 dark:bg-blue-400";
    case "idle":
    case "completed":
      return "bg-green-500 dark:bg-green-400";
    case "paused":
      return "bg-yellow-500 dark:bg-yellow-400";
    case "error":
    case "failed":
      return "bg-red-500 dark:bg-red-400";
    default:
      return "bg-gray-500 dark:bg-gray-400";
  }
}

export function ThreadViewV2({
  stream,
  displayThread,
  onBackToHome,
}: ThreadViewV2Props) {
  const { user } = useUser();
  const [chatInput, setChatInput] = useState("");
  const [optimisticMessage, setOptimisticMessage] =
    useState<HumanMessageSDK | null>(null);
  const [errorState, setErrorState] = useState<ErrorState | null>(null);
  const [isApproving, setIsApproving] = useState(false);
  const [isTaskSidebarOpen, setIsTaskSidebarOpen] = useState(false);

  // Get interrupt from stream
  const interruptData = stream.interrupt?.value as InterruptValue | undefined;
  const hasInterrupt =
    !!interruptData &&
    (displayThread.status === "paused" || !!stream.interrupt);

  // Handle approve interrupt
  const handleApprove = async () => {
    if (!interruptData) return;
    setIsApproving(true);
    try {
      stream.submit({}, { command: { resume: true } });
    } finally {
      setIsApproving(false);
    }
  };

  // Handle reject interrupt
  const handleReject = async () => {
    if (!interruptData) return;
    setIsApproving(true);
    try {
      stream.submit({}, { command: { resume: false } });
    } finally {
      setIsApproving(false);
    }
  };

  // Load optimistic message from sessionStorage on mount
  useEffect(() => {
    if (displayThread.id) {
      try {
        const stored = sessionStorage.getItem(
          `lg:initial-message:${displayThread.id}`,
        );
        if (stored) {
          const parsed = JSON.parse(stored);
          setOptimisticMessage(parsed);
        }
      } catch {
        // no-op
      }
    }
  }, [displayThread.id]);

  // Clear optimistic message when we receive real messages
  useEffect(() => {
    if (stream.messages.length > 1 && optimisticMessage) {
      setOptimisticMessage(null);
      if (displayThread.id) {
        try {
          sessionStorage.removeItem(`lg:initial-message:${displayThread.id}`);
        } catch {
          // no-op
        }
      }
    }
  }, [stream.messages, optimisticMessage, displayThread.id]);

  // Handle errors
  useEffect(() => {
    if (stream.error) {
      const rawErrorMessage =
        typeof stream.error === "object" && "message" in stream.error
          ? (stream.error.message as string)
          : "An unknown error occurred";

      setErrorState({
        message: rawErrorMessage,
      });
    } else {
      setErrorState(null);
    }
  }, [stream.error]);

  const handleSendMessage = () => {
    if (!chatInput.trim()) return;

    const messageId = uuidv4();
    const newMessage: HumanMessageSDK = {
      id: messageId,
      type: "human",
      content: chatInput.trim(),
    };

    if (displayThread.id) {
      try {
        sessionStorage.setItem(
          `lg:initial-message:${displayThread.id}`,
          JSON.stringify(newMessage),
        );
      } catch {
        // no-op
      }
    }

    setOptimisticMessage(newMessage);
    setChatInput("");

    const humanMessage = new HumanMessage({
      id: `${DO_NOT_RENDER_ID_PREFIX}${messageId}`,
      content: chatInput.trim(),
    });

    stream.submit({ messages: [humanMessage as any] });
  };

  const cancelRun = () => {
    stream.stop();
  };

  // Filter messages
  const filteredMessages = stream.messages.filter((message) => {
    return !message.id?.startsWith(DO_NOT_RENDER_ID_PREFIX);
  });

  const displayMessages = optimisticMessage
    ? [
        optimisticMessage,
        ...filteredMessages.filter((msg) => msg.id !== optimisticMessage.id),
      ]
    : filteredMessages;

  // For left sidebar: show human messages + AI text responses (conversational)
  // For right pane: show tool calls, tool results, approval card (actions)
  const chatMessages = displayMessages.filter((m) => {
    // Human messages always go in chat
    if (m.type === "human") return true;
    // AI messages without tool calls go in chat (they have conversational content)
    if (isAIMessageSDK(m) && (!m.tool_calls || m.tool_calls.length === 0)) {
      const content = m.content ? getMessageContentString(m.content) : "";
      return content.trim().length > 0;
    }
    return false;
  });

  const actionMessages = displayMessages.filter((m) => {
    // Tool messages go in actions
    if (isToolMessageSDK(m)) return true;
    // AI messages with tool calls go in actions
    if (isAIMessageSDK(m) && m.tool_calls && m.tool_calls.length > 0)
      return true;
    return false;
  });

  const isLoading = stream.isLoading;
  const streamValues = stream.values as DeepAgentState | undefined;
  const todos = streamValues?.todos;
  const tokenData = streamValues?.tokenData;

  return (
    <div className="bg-background flex h-screen flex-1 flex-col">
      {/* Header - matches V1 */}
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
                getStatusColor(displayThread.status),
              )}
            ></div>
            <span className="text-muted-foreground max-w-[500px] truncate font-mono text-sm">
              {displayThread.title || "New Thread"}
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

      {/* Main Content - Split Layout (matches V1) */}
      <div className="flex w-full pt-12">
        {/* Left Sidebar - Chat Messages (ManagerChat style) */}
        <div className="border-border bg-muted/30 flex h-full w-1/3 flex-col overflow-hidden border-r">
          <div className="relative flex-1">
            <StickToBottom
              className="absolute inset-0"
              initial={true}
            >
              <StickyToBottomContent
                className="scrollbar-pretty-auto h-full"
                contentClassName="space-y-4 p-4"
                content={
                  <>
                    {chatMessages.map((message, idx) => {
                      const messageContentString = message.content
                        ? getMessageContentString(message.content)
                        : "";
                      const messageKey = message.id || `chat-${idx}`;
                      const isHuman = message.type === "human";

                      return (
                        <div
                          key={messageKey}
                          className="group bg-muted flex items-start gap-3 rounded-lg p-3"
                        >
                          <div className="mt-0.5 flex-shrink-0">
                            {isHuman ? (
                              user?.avatar_url ? (
                                <div className="bg-muted flex h-6 w-6 items-center justify-center overflow-hidden rounded-full">
                                  <img
                                    src={user.avatar_url}
                                    alt={user.login}
                                    className="h-full w-full object-cover"
                                  />
                                </div>
                              ) : (
                                <div className="bg-muted flex h-6 w-6 items-center justify-center rounded-full">
                                  <User className="text-muted-foreground h-4 w-4" />
                                </div>
                              )
                            ) : (
                              <div className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-100 dark:bg-blue-950/50">
                                <Bot className="size-4.5 text-blue-700 dark:text-blue-300" />
                              </div>
                            )}
                          </div>
                          <div className="relative min-w-0 flex-1 space-y-1 overflow-x-hidden">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-muted-foreground text-xs font-medium">
                                {isHuman ? user?.login || "You" : "Open SWE"}
                              </span>
                              <div className="opacity-0 transition-opacity group-hover:opacity-100">
                                <MessageCopyButton
                                  content={messageContentString}
                                />
                              </div>
                            </div>
                            {messageContentString ? (
                              <BasicMarkdownText className="text-foreground overflow-x-hidden text-sm">
                                {messageContentString}
                              </BasicMarkdownText>
                            ) : (
                              <LoadingDots />
                            )}
                          </div>
                        </div>
                      );
                    })}

                    {errorState ? (
                      <CollapsibleAlert
                        variant="destructive"
                        errorState={errorState}
                        icon={<AlertCircle className="size-4" />}
                      />
                    ) : null}
                  </>
                }
                footer={
                  <div className="absolute right-0 bottom-4 left-0 flex w-full justify-center">
                    <ScrollToBottom className="animate-in fade-in-0 zoom-in-95" />
                  </div>
                }
              />
            </StickToBottom>
          </div>

          {/* Input area */}
          <div className="border-border bg-muted/30 border-t p-4">
            <div className="flex gap-2">
              <Textarea
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Type your message..."
                className="border-border bg-background text-foreground placeholder:text-muted-foreground min-h-[60px] flex-1 resize-none text-sm"
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    (e.metaKey || e.ctrlKey) &&
                    !isLoading &&
                    !!chatInput.trim()
                  ) {
                    e.preventDefault();
                    handleSendMessage();
                  }
                }}
              />
              {isLoading ? (
                <TooltipIconButton
                  className="size-8 rounded-full border border-white/20 transition-all duration-200 hover:border-white/30 disabled:border-transparent"
                  variant="destructive"
                  onClick={cancelRun}
                  tooltip="Cancel run"
                >
                  <Loader2 className="size-4 animate-spin" />
                </TooltipIconButton>
              ) : (
                <Button
                  onClick={handleSendMessage}
                  disabled={!chatInput.trim()}
                  size="icon"
                  variant="brand"
                  className="size-8 rounded-full border border-white/20 transition-all duration-200 hover:border-white/30 disabled:border-transparent"
                >
                  <ArrowUp className="size-4" />
                </Button>
              )}
            </div>
            <div className="text-muted-foreground mt-2 text-xs">
              Press Cmd+Enter to send
            </div>
          </div>
        </div>

        {/* Right Side - Actions (matches V1 layout) */}
        <div
          className="flex flex-1 flex-col px-4 pt-4"
          style={{ height: "calc(100vh - 3rem)" }}
        >
          {/* Header with progress bar and token usage */}
          <div className="mb-4 flex flex-shrink-0 items-center gap-3">
            {/* Progress bar for tasks */}
            {todos && todos.length > 0 && (
              <div className="flex-1">
                <TodosProgressBar
                  todos={todos}
                  onOpenSidebar={() => setIsTaskSidebarOpen(true)}
                />
              </div>
            )}
            {/* Token usage stats */}
            <TokenUsage tokenData={tokenData} />
          </div>

          {/* Actions Card */}
          <div className="min-h-0 flex-1">
            <Card className="border-border bg-card relative h-full p-0">
              <CardContent className="h-full p-0">
                <StickToBottom
                  className="absolute inset-0 h-full"
                  initial={true}
                >
                  <StickyToBottomContent
                    className="scrollbar-pretty-auto h-full"
                    contentClassName="space-y-4 p-4"
                    content={
                      <>
                        {actionMessages.length === 0 && !isLoading && (
                          <div className="flex items-center justify-center gap-2 py-8">
                            <Clock className="text-muted-foreground size-4" />
                            <span className="text-muted-foreground text-sm">
                              No actions yet
                            </span>
                          </div>
                        )}

                        {actionMessages.map((message, messageIndex) => {
                          const isAI = isAIMessageSDK(message);
                          const isTool = isToolMessageSDK(message);
                          const messageKey =
                            message.id || `action-${messageIndex}`;

                          // Tool result messages
                          if (isTool) {
                            return (
                              <ToolResultCard
                                key={messageKey}
                                message={message}
                              />
                            );
                          }

                          // AI messages with tool calls
                          if (
                            isAI &&
                            message.tool_calls &&
                            message.tool_calls.length > 0
                          ) {
                            const textContent = message.content
                              ? getMessageContentString(message.content)
                              : "";
                            return (
                              <div
                                key={messageKey}
                                className="space-y-3"
                              >
                                {textContent && (
                                  <div className="group flex items-start gap-3">
                                    <div className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-blue-100 dark:bg-blue-950/50">
                                      <Bot className="h-4 w-4 text-blue-700 dark:text-blue-300" />
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <BasicMarkdownText className="text-foreground text-sm">
                                        {textContent}
                                      </BasicMarkdownText>
                                    </div>
                                  </div>
                                )}
                                <div className="space-y-2">
                                  {message.tool_calls.map(
                                    (toolCall: any, idx: number) => (
                                      <ToolCallCard
                                        key={idx}
                                        toolCall={toolCall}
                                      />
                                    ),
                                  )}
                                </div>
                              </div>
                            );
                          }

                          return null;
                        })}

                        {isLoading && actionMessages.length === 0 && (
                          <div className="flex items-center gap-3">
                            <div className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-100 dark:bg-blue-950/50">
                              <Bot className="h-4 w-4 text-blue-700 dark:text-blue-300" />
                            </div>
                            <LoadingDots />
                          </div>
                        )}

                        {/* Approval card for interrupted operations */}
                        {hasInterrupt && interruptData && (
                          <ApprovalCard
                            interrupt={interruptData}
                            onApprove={handleApprove}
                            onReject={handleReject}
                            isSubmitting={isApproving}
                          />
                        )}
                      </>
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
          </div>
        </div>
      </div>

      {/* Tasks Sidebar */}
      <TodosSidebar
        isOpen={isTaskSidebarOpen}
        onClose={() => setIsTaskSidebarOpen(false)}
        todos={todos}
      />
    </div>
  );
}
