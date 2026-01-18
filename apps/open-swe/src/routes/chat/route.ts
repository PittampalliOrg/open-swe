import { Hono } from "hono";
import {
  convertToModelMessages,
  createUIMessageStream,
  JsonToSseTransformStream,
  stepCountIs,
  streamText,
} from "ai";
import { getLanguageModel, DEFAULT_MODEL } from "../../lib/ai/providers.js";
import { createShellTool } from "../../lib/ai/tools/shell.js";
import { createGrepTool } from "../../lib/ai/tools/grep.js";
import { createTextEditorTool } from "../../lib/ai/tools/text-editor.js";
import type { TargetRepository } from "@openswe/shared/open-swe/types";
import { getRepoAbsolutePath } from "@openswe/shared/git";
import { GITHUB_WORKFLOWS_PERMISSIONS_PROMPT } from "../../graphs/shared/prompts.js";

// Simplified config type for AI SDK tools (doesn't need LangGraph-specific fields)
interface ToolConfig {
  configurable: {
    "x-local-mode"?: string;
    [key: string]: string | undefined;
  };
}

export const chatApp = new Hono();

// System prompt for the unified agent
const SYSTEM_PROMPT = `<identity>
You are Open SWE, an autonomous software engineering assistant built to help developers with coding tasks. You operate in a sandboxed environment with full access to a git repository.
</identity>

<capabilities>
You have access to the following tools:
- shell: Execute shell commands in the repository
- grep: Search for patterns in files using ripgrep
- str_replace_based_edit_tool: View, create, and edit files

All changes you make are tracked by git automatically.
</capabilities>

<core_behavior>
- Persistence: Keep working until the task is completely resolved
- Accuracy: Never guess - always use tools to gather accurate data
- Safety: Make minimal, targeted changes. Don't modify unrelated code
</core_behavior>

<coding_standards>
- Read files before modifying them
- Fix root causes, not symptoms
- Maintain existing code style
- Remove unnecessary inline comments
- Never add copyright/license headers unless requested
- Write concise and clear code
</coding_standards>

<tool_usage>
- Use grep for searching files. Never run grep via shell - use the grep tool directly
- Read files before editing them
- Make precise, targeted edits
- Test changes when possible
</tool_usage>

${GITHUB_WORKFLOWS_PERMISSIONS_PROMPT}
`;

interface ChatRequestBody {
  id: string;
  message?: {
    id: string;
    role: string;
    parts: unknown[];
  };
  messages?: Array<{
    id: string;
    role: string;
    parts: unknown[];
  }>;
  targetRepository: TargetRepository;
  config?: {
    model?: string;
  };
}

chatApp.post("/", async (c) => {
  try {
    const body = (await c.req.json()) as ChatRequestBody;
    const { id, message, messages, targetRepository, config } = body;

    if (!targetRepository) {
      return c.json({ error: "targetRepository is required" }, 400);
    }

    // Determine messages to use
    const isToolApprovalFlow = Boolean(messages);
    const uiMessages = isToolApprovalFlow
      ? messages!
      : message
        ? [message]
        : [];

    if (uiMessages.length === 0) {
      return c.json({ error: "No messages provided" }, 400);
    }

    // Create config for tools (simplified from LangGraph's GraphConfig)
    const toolConfig: ToolConfig = {
      configurable: {
        // Can be set to "true" to enable local mode execution
        "x-local-mode": process.env.OPEN_SWE_LOCAL_MODE,
      },
    };

    // Create tools (cast to any for LangGraph-free usage)
    const shellTool = createShellTool(targetRepository, toolConfig as any);
    const grepTool = createGrepTool(targetRepository, toolConfig as any);
    const textEditorTool = createTextEditorTool(
      targetRepository,
      toolConfig as any,
    );

    const repoRoot = getRepoAbsolutePath(targetRepository);
    const dynamicSystemPrompt =
      SYSTEM_PROMPT +
      `\n\n<repository_info>
Working directory: ${repoRoot}
Repository: ${targetRepository.owner}/${targetRepository.repo}
</repository_info>`;

    // Create the streaming response
    const stream = createUIMessageStream({
      execute: async ({ writer }) => {
        const result = streamText({
          model: getLanguageModel(config?.model || DEFAULT_MODEL),
          system: dynamicSystemPrompt,
          messages: await convertToModelMessages(
            uiMessages as Parameters<typeof convertToModelMessages>[0],
          ),
          tools: {
            shell: shellTool,
            grep: grepTool,
            str_replace_based_edit_tool: textEditorTool,
          },
          stopWhen: stepCountIs(50),
        });

        result.consumeStream();

        writer.merge(
          result.toUIMessageStream({
            sendReasoning: true,
          }),
        );
      },
      generateId: () => crypto.randomUUID(),
      onFinish: async ({ messages: finishedMessages }) => {
        // TODO: Save messages to database if needed
        console.log(
          `Chat ${id} finished with ${finishedMessages.length} messages`,
        );
      },
      onError: () => {
        return "An error occurred while processing your request.";
      },
    });

    // Return the streaming response
    const transformedStream = stream.pipeThrough(
      new JsonToSseTransformStream(),
    );
    // Cast needed for Hono/Node.js compatibility with web streams
    return new Response(transformedStream as any, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  } catch (error) {
    console.error("Chat API error:", error);
    return c.json(
      { error: error instanceof Error ? error.message : "Unknown error" },
      500,
    );
  }
});

export default chatApp;
