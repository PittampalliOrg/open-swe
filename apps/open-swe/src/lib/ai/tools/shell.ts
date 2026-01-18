import { tool } from "ai";
import { z } from "zod";
import type {
  TargetRepository,
  GraphConfig,
} from "@openswe/shared/open-swe/types";
import { getSandboxErrorFields } from "../../../utils/sandbox-error-fields.js";
import { TIMEOUT_SEC } from "@openswe/shared/constants";
import { getRepoAbsolutePath } from "@openswe/shared/git";
import { createShellExecutor } from "../../../utils/shell-executor/index.js";

const DEFAULT_ENV = {
  // Prevents corepack from showing a y/n download prompt which causes the command to hang
  COREPACK_ENABLE_DOWNLOAD_PROMPT: "0",
};

export function createShellTool(
  targetRepository: TargetRepository,
  config: GraphConfig,
) {
  const repoRoot = getRepoAbsolutePath(targetRepository);

  return tool({
    description: "Runs a shell command, and returns its output.",
    inputSchema: z.object({
      command: z
        .array(z.string())
        .describe(
          "The command to run. Ensure the command is properly formatted, with arguments in the correct order, and including any wrapping strings, quotes, etc. By default, this command will be executed in the root of the repository, unless a custom workdir is specified.",
        ),
      workdir: z
        .string()
        .default(repoRoot)
        .describe(
          `The working directory for the command. Defaults to the root of the repository (${repoRoot}). You should only specify this if the command you're running can not be executed from the root of the repository.`,
        ),
      timeout: z
        .number()
        .optional()
        .default(TIMEOUT_SEC)
        .describe(
          "The maximum time to wait for the command to complete in seconds. For commands which may require a long time to complete, such as running tests, you should increase this value.",
        ),
    }),
    execute: async ({ command, workdir, timeout }) => {
      try {
        const executor = createShellExecutor(config);
        const response = await executor.executeCommand({
          command,
          workdir,
          timeout: timeout ?? TIMEOUT_SEC,
          env: DEFAULT_ENV,
        });

        if (response.exitCode !== 0) {
          const errorResult = response.result ?? response.artifacts?.stdout;
          throw new Error(
            `Command failed. Exit code: ${response.exitCode}\nResult: ${errorResult}`,
          );
        }
        return {
          result: response.result ?? `exit code: ${response.exitCode}`,
          status: "success" as const,
        };
      } catch (error: unknown) {
        const errorFields = getSandboxErrorFields(error);
        if (errorFields) {
          return {
            result: `Error: ${errorFields.result ?? errorFields.artifacts?.stdout}`,
            status: "error" as const,
          };
        }

        return {
          result: `Error: ${error instanceof Error ? error.message : String(error)}`,
          status: "error" as const,
        };
      }
    },
  });
}
