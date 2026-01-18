import { tool } from "ai";
import { z } from "zod";
import { join } from "path";
import type {
  TargetRepository,
  GraphConfig,
} from "@openswe/shared/open-swe/types";
import { getRepoAbsolutePath } from "@openswe/shared/git";
import { getSandboxSessionOrThrow } from "../../../tools/utils/get-sandbox-id.js";
import {
  handleViewCommand,
  handleStrReplaceCommand,
  handleCreateCommand,
  handleInsertCommand,
} from "../../../tools/builtin-tools/handlers.js";
import {
  isLocalMode,
  getLocalWorkingDirectory,
} from "@openswe/shared/open-swe/local-mode";
import { TIMEOUT_SEC } from "@openswe/shared/constants";
import { getLocalShellExecutor } from "../../../utils/shell-executor/index.js";

export function createTextEditorTool(
  targetRepository: TargetRepository,
  config: GraphConfig,
) {
  const localMode = isLocalMode(config);
  const repoRoot = localMode
    ? getLocalWorkingDirectory()
    : getRepoAbsolutePath(targetRepository);

  return tool({
    description:
      "A text editor tool that can view, create, and edit files. " +
      `The working directory is \`${repoRoot}\`. Ensure file paths are absolute and properly formatted. ` +
      "Supports commands: view (read file/directory), str_replace (replace text), create (new file), insert (add text at line).",
    inputSchema: z.object({
      command: z
        .enum(["view", "str_replace", "create", "insert"])
        .describe(
          "The command to execute: view, str_replace, create, or insert",
        ),
      path: z
        .string()
        .describe("The path to the file or directory to operate on"),
      view_range: z
        .tuple([z.number(), z.number()])
        .optional()
        .describe(
          "Optional array of two integers [start, end] specifying line numbers to view. Line numbers are 1-indexed. Use -1 for end to read to end of file. Only applies to view command.",
        ),
      old_str: z
        .string()
        .optional()
        .describe(
          "The text to replace (must match exactly, including whitespace and indentation). Required for str_replace command.",
        ),
      new_str: z
        .string()
        .optional()
        .describe(
          "The new text to insert. Required for str_replace and insert commands.",
        ),
      file_text: z
        .string()
        .optional()
        .describe(
          "The content to write to the new file. Required for create command.",
        ),
      insert_line: z
        .number()
        .optional()
        .describe(
          "The line number after which to insert the text (0 for beginning of file). Required for insert command.",
        ),
    }),
    execute: async (input) => {
      try {
        const {
          command,
          path,
          view_range,
          old_str,
          new_str,
          file_text,
          insert_line,
        } = input;

        const localAbsolutePath = getLocalWorkingDirectory();
        const sandboxAbsolutePath = getRepoAbsolutePath(targetRepository);
        const workDir = localMode ? localAbsolutePath : sandboxAbsolutePath;
        let result: string;

        if (localMode) {
          // Local mode: use LocalShellExecutor for file operations
          const executor = getLocalShellExecutor(localAbsolutePath);

          // Convert sandbox path to local path
          let localPath = path;
          if (path.startsWith("/home/daytona/project/")) {
            // Remove the sandbox prefix to get the relative path
            localPath = path.replace("/home/daytona/project/", "");
          } else if (path.startsWith("/home/daytona/local/")) {
            // Remove the local sandbox prefix to get the relative path
            localPath = path.replace("/home/daytona/local/", "");
          }
          const filePath = join(workDir, localPath);

          switch (command) {
            case "view": {
              // Use cat command to view file content
              const viewResponse = await executor.executeCommand(
                `cat "${filePath}"`,
                {
                  workdir: workDir,
                  timeout: TIMEOUT_SEC,
                  localMode: true,
                },
              );
              if (viewResponse.exitCode !== 0) {
                throw new Error(`Failed to read file: ${viewResponse.result}`);
              }
              result = viewResponse.result;
              break;
            }
            case "str_replace": {
              if (!old_str || new_str === undefined) {
                throw new Error(
                  "str_replace command requires both old_str and new_str parameters",
                );
              }
              // Use sed command for string replacement with proper escaping
              const escapedOldStr = old_str
                .replace(/\\/g, "\\\\")
                .replace(/\//g, "\\/")
                .replace(/'/g, "'\"'\"'");
              const escapedNewStr = new_str
                .replace(/\\/g, "\\\\")
                .replace(/\//g, "\\/")
                .replace(/'/g, "'\"'\"'");

              const sedResponse = await executor.executeCommand(
                `sed -i 's/${escapedOldStr}/${escapedNewStr}/g' "${filePath}"`,
                {
                  workdir: workDir,
                  timeout: TIMEOUT_SEC,
                  localMode: true,
                },
              );
              if (sedResponse.exitCode !== 0) {
                throw new Error(
                  `Failed to replace string: ${sedResponse.result}`,
                );
              }
              result = `Successfully replaced '${old_str}' with '${new_str}' in ${path}`;
              break;
            }
            case "create": {
              if (!file_text) {
                throw new Error("create command requires file_text parameter");
              }
              // Create file with content using proper escaping
              const escapedFileText = file_text
                .replace(/\\/g, "\\\\")
                .replace(/'/g, "'\"'\"'");

              const createResponse = await executor.executeCommand(
                `echo '${escapedFileText}' > "${filePath}"`,
                {
                  workdir: workDir,
                  timeout: TIMEOUT_SEC,
                  localMode: true,
                },
              );
              if (createResponse.exitCode !== 0) {
                throw new Error(
                  `Failed to create file: ${createResponse.result}`,
                );
              }
              result = `Successfully created file ${path}`;
              break;
            }
            case "insert": {
              if (insert_line === undefined || new_str === undefined) {
                throw new Error(
                  "insert command requires both insert_line and new_str parameters",
                );
              }
              // Insert line at specific position with proper escaping
              const escapedNewStr = new_str
                .replace(/\\/g, "\\\\")
                .replace(/\//g, "\\/")
                .replace(/'/g, "'\"'\"'");

              const insertResponse = await executor.executeCommand(
                `sed -i '${insert_line}i\\${escapedNewStr}' "${filePath}"`,
                {
                  workdir: workDir,
                  timeout: TIMEOUT_SEC,
                  localMode: true,
                },
              );
              if (insertResponse.exitCode !== 0) {
                throw new Error(
                  `Failed to insert line: ${insertResponse.result}`,
                );
              }
              result = `Successfully inserted line at position ${insert_line} in ${path}`;
              break;
            }
            default:
              throw new Error(`Unknown command: ${command}`);
          }
        } else {
          // Sandbox mode: use existing handlers
          const sandbox = await getSandboxSessionOrThrow(input);

          switch (command) {
            case "view":
              result = await handleViewCommand(sandbox, config, {
                path,
                workDir,
                viewRange: view_range,
              });
              break;
            case "str_replace":
              if (!old_str || new_str === undefined) {
                throw new Error(
                  "str_replace command requires both old_str and new_str parameters",
                );
              }
              result = await handleStrReplaceCommand(sandbox, config, {
                path,
                workDir,
                oldStr: old_str,
                newStr: new_str,
              });
              break;
            case "create":
              if (!file_text) {
                throw new Error("create command requires file_text parameter");
              }
              result = await handleCreateCommand(sandbox, config, {
                path,
                workDir,
                fileText: file_text,
              });
              break;
            case "insert":
              if (insert_line === undefined || new_str === undefined) {
                throw new Error(
                  "insert command requires both insert_line and new_str parameters",
                );
              }
              result = await handleInsertCommand(sandbox, config, {
                path,
                workDir,
                insertLine: insert_line,
                newStr: new_str,
              });
              break;
            default:
              throw new Error(`Unknown command: ${command}`);
          }
        }

        return { result, status: "success" as const };
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : String(error);
        return {
          result: `Error: ${errorMessage}`,
          status: "error" as const,
        };
      }
    },
  });
}
