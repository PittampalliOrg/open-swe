import { tool } from "ai";
import { z } from "zod";
import type {
  TargetRepository,
  GraphConfig,
} from "@openswe/shared/open-swe/types";
import { getSandboxErrorFields } from "../../../utils/sandbox-error-fields.js";
import { TIMEOUT_SEC } from "@openswe/shared/constants";
import { getRepoAbsolutePath } from "@openswe/shared/git";
import {
  isLocalMode,
  getLocalWorkingDirectory,
} from "@openswe/shared/open-swe/local-mode";
import { formatGrepCommand } from "@openswe/shared/open-swe/tools";
import { createShellExecutor } from "../../../utils/shell-executor/index.js";
import { wrapScript } from "../../../utils/wrap-script.js";

export function createGrepTool(
  targetRepository: TargetRepository,
  config: GraphConfig,
) {
  const repoRoot = getRepoAbsolutePath(targetRepository);

  return tool({
    description: `Execute a grep (ripgrep) search in the repository. Should be used to search for content via string matching or regex in the codebase. The working directory this command will be executed in is \`${repoRoot}\`.`,
    inputSchema: z.object({
      query: z
        .string()
        .describe(
          "The string or regex to search the codebase for. If passing a plain string, ensure to also set the 'match_string' field to true. If passing a regex, ensure to also set the 'match_string' field to false.",
        ),
      match_string: z
        .boolean()
        .optional()
        .default(false)
        .describe(
          "Whether or not to treat the query as a fixed string to search for. If true, it will search for results which match the query exactly. If false, the query will be treated as a regex. Defaults to false.",
        ),
      case_sensitive: z
        .boolean()
        .optional()
        .default(false)
        .describe(
          "Whether or not to make the search case sensitive. Defaults to false.",
        ),
      context_lines: z
        .number()
        .optional()
        .default(0)
        .describe(
          "Number of lines of context to include before/after matches.",
        ),
      exclude_files: z
        .string()
        .optional()
        .describe("Glob pattern of files to exclude"),
      include_files: z
        .string()
        .optional()
        .describe("Glob pattern of files to include"),
      max_results: z
        .number()
        .optional()
        .default(0)
        .describe(
          "Maximum number of results to return. Defaults to 0, which returns all results.",
        ),
      file_types: z
        .array(z.string())
        .optional()
        .describe(
          "Restrict to certain file extensions (e.g., ['.js', '.ts']).",
        ),
      follow_symlinks: z
        .boolean()
        .optional()
        .default(false)
        .describe("Whether or not to follow symlinks. Defaults to false."),
    }),
    execute: async (input) => {
      try {
        const command = formatGrepCommand(input);
        const localMode = isLocalMode(config);
        const localAbsolutePath = getLocalWorkingDirectory();
        const sandboxAbsolutePath = getRepoAbsolutePath(targetRepository);
        const workDir = localMode ? localAbsolutePath : sandboxAbsolutePath;

        const executor = createShellExecutor(config);
        const response = await executor.executeCommand({
          command: wrapScript(command.join(" ")),
          workdir: workDir,
          timeout: TIMEOUT_SEC,
        });

        let successResult = response.result;

        if (
          response.exitCode === 1 ||
          (response.exitCode === 127 && response.result.startsWith("sh: 1: "))
        ) {
          const errorResult = response.result ?? response.artifacts?.stdout;
          successResult = `Exit code 1. No results found.\n\n${errorResult}`;
        } else if (response.exitCode > 1) {
          const errorResult = response.result ?? response.artifacts?.stdout;
          throw new Error(
            `Failed to run grep search command. Exit code: ${response.exitCode}\nError: ${errorResult}`,
          );
        }

        return {
          result: successResult,
          status: "success" as const,
        };
      } catch (e) {
        const errorFields = getSandboxErrorFields(e);
        if (errorFields) {
          const errorResult =
            errorFields.result ?? errorFields.artifacts?.stdout;
          return {
            result: `Failed to run search command. Exit code: ${errorFields.exitCode}\nError: ${errorResult}`,
            status: "error" as const,
          };
        }

        const errorMessage = e instanceof Error ? e.message : String(e);
        return {
          result: `Failed to run grep search command: ${errorMessage}`,
          status: "error" as const,
        };
      }
    },
  });
}
