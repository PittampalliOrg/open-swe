import { LocalExecuteResponse } from "./shell-executor/types.js";

export function getSandboxErrorFields(
  error: unknown,
): LocalExecuteResponse | undefined {
  if (
    !error ||
    typeof error !== "object" ||
    !("result" in error) ||
    !error.result ||
    typeof error.result !== "string" ||
    !("exitCode" in error) ||
    typeof error.exitCode !== "number"
  ) {
    return undefined;
  }

  return error as LocalExecuteResponse;
}
