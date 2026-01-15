import { describe, it, expect, jest, beforeEach } from "@jest/globals";
import { HttpShellExecutor } from "../utils/shell-executor/http-shell-executor.js";

// Mock fetch globally
const mockFetch = jest.fn<typeof fetch>();
global.fetch = mockFetch as unknown as typeof fetch;

describe("HttpShellExecutor", () => {
  const routerUrl = "http://sandbox-router.agent-sandbox:8080";
  const sandboxId = "test-sandbox-123";

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe("constructor", () => {
    it("should create executor with valid config", () => {
      const executor = new HttpShellExecutor({ routerUrl, sandboxId });
      expect(executor).toBeInstanceOf(HttpShellExecutor);
    });

    it("should throw if routerUrl is missing", () => {
      expect(() => new HttpShellExecutor({ routerUrl: "", sandboxId })).toThrow(
        "routerUrl is required",
      );
    });

    it("should throw if sandboxId is missing", () => {
      expect(() => new HttpShellExecutor({ routerUrl, sandboxId: "" })).toThrow(
        "sandboxId is required",
      );
    });
  });

  describe("executeCommand", () => {
    it("should execute commands via HTTP API", async () => {
      const executor = new HttpShellExecutor({ routerUrl, sandboxId });

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          exit_code: 0,
          stdout: "test output\n",
          stderr: "",
        }),
      } as Response);

      const result = await executor.executeCommand('echo "test"');

      expect(result.exitCode).toBe(0);
      expect(result.result).toContain("test output");
      expect(result.artifacts?.stdout).toBe("test output\n");
      expect(result.artifacts?.stderr).toBe("");

      expect(mockFetch).toHaveBeenCalledWith(
        `${routerUrl}/sandboxes/${sandboxId}/exec`,
        expect.objectContaining({
          method: "POST",
          headers: { "Content-Type": "application/json" },
        }),
      );
    });

    it("should handle non-zero exit codes", async () => {
      const executor = new HttpShellExecutor({ routerUrl, sandboxId });

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          exit_code: 1,
          stdout: "",
          stderr: "command not found",
        }),
      } as Response);

      const result = await executor.executeCommand("nonexistent-command");

      expect(result.exitCode).toBe(1);
      expect(result.artifacts?.stderr).toBe("command not found");
    });

    it("should pass workdir to the API", async () => {
      const executor = new HttpShellExecutor({ routerUrl, sandboxId });

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          exit_code: 0,
          stdout: "/custom/dir\n",
          stderr: "",
        }),
      } as Response);

      await executor.executeCommand("pwd", { workdir: "/custom/dir" });

      const callArgs = mockFetch.mock.calls[0];
      const body = JSON.parse(callArgs[1]?.body as string);
      expect(body.workdir).toBe("/custom/dir");
    });

    it("should use default workdir /workspace", async () => {
      const executor = new HttpShellExecutor({ routerUrl, sandboxId });

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          exit_code: 0,
          stdout: "/workspace\n",
          stderr: "",
        }),
      } as Response);

      await executor.executeCommand("pwd");

      const callArgs = mockFetch.mock.calls[0];
      const body = JSON.parse(callArgs[1]?.body as string);
      expect(body.workdir).toBe("/workspace");
    });

    it("should pass environment variables to the API", async () => {
      const executor = new HttpShellExecutor({ routerUrl, sandboxId });

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          exit_code: 0,
          stdout: "hello\n",
          stderr: "",
        }),
      } as Response);

      await executor.executeCommand("echo $TEST_VAR", {
        env: { TEST_VAR: "hello" },
      });

      const callArgs = mockFetch.mock.calls[0];
      const body = JSON.parse(callArgs[1]?.body as string);
      expect(body.env).toEqual({ TEST_VAR: "hello" });
    });

    it("should pass timeout to the API", async () => {
      const executor = new HttpShellExecutor({ routerUrl, sandboxId });

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          exit_code: 0,
          stdout: "",
          stderr: "",
        }),
      } as Response);

      await executor.executeCommand("sleep 5", { timeout: 10000 });

      const callArgs = mockFetch.mock.calls[0];
      const body = JSON.parse(callArgs[1]?.body as string);
      expect(body.timeout).toBe(10000);
    });

    it("should use default timeout of 120000ms", async () => {
      const executor = new HttpShellExecutor({ routerUrl, sandboxId });

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          exit_code: 0,
          stdout: "",
          stderr: "",
        }),
      } as Response);

      await executor.executeCommand("ls");

      const callArgs = mockFetch.mock.calls[0];
      const body = JSON.parse(callArgs[1]?.body as string);
      expect(body.timeout).toBe(120000);
    });

    it("should handle HTTP errors", async () => {
      const executor = new HttpShellExecutor({ routerUrl, sandboxId });

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
        text: async () => "Sandbox not found",
      } as Response);

      await expect(executor.executeCommand("ls")).rejects.toThrow(
        "HTTP 500: Sandbox not found",
      );
    });

    it("should handle network errors", async () => {
      const executor = new HttpShellExecutor({ routerUrl, sandboxId });

      mockFetch.mockRejectedValueOnce(new Error("Network error"));

      await expect(executor.executeCommand("ls")).rejects.toThrow(
        "Network error",
      );
    });

    it("should handle timeout errors from the API", async () => {
      const executor = new HttpShellExecutor({ routerUrl, sandboxId });

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          exit_code: 124,
          stdout: "",
          stderr: "Command timed out",
          timeout: true,
        }),
      } as Response);

      const result = await executor.executeCommand("sleep 200", {
        timeout: 1000,
      });

      expect(result.exitCode).toBe(124);
      expect(result.artifacts?.stderr).toContain("timed out");
    });
  });

  describe("getEndpointUrl", () => {
    it("should construct correct endpoint URL", () => {
      const executor = new HttpShellExecutor({ routerUrl, sandboxId });
      // Access private method for testing via type assertion
      const url = (executor as { getEndpointUrl(): string }).getEndpointUrl();
      expect(url).toBe(`${routerUrl}/sandboxes/${sandboxId}/exec`);
    });
  });
});
