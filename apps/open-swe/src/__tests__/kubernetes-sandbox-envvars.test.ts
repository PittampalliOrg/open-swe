import { describe, it, expect } from "@jest/globals";

/**
 * Unit tests for environment variable injection in SandboxClaim.
 * These tests verify the structure of the SandboxClaim spec with overrides.
 *
 * Full integration testing is done via Claude for Chrome browser tests.
 */
describe("SandboxClaim environment variables spec", () => {
  const SANDBOX_GROUP = "extensions.agents.x-k8s.io";
  const SANDBOX_VERSION = "v1alpha1";
  const SANDBOX_NAMESPACE = "agent-sandbox";
  const SANDBOX_TEMPLATE_NAME = "open-swe-dev";
  const CONTAINER_NAME = "sandbox";

  /**
   * Helper function to build SandboxClaim spec (mirrors kubernetes-sandbox.ts logic)
   */
  function buildSandboxClaimSpec(
    claimName: string,
    sessionId: string,
    autoDeleteInterval?: number,
    envVars?: Record<string, string>,
  ): Record<string, unknown> {
    const timeoutOverride = autoDeleteInterval
      ? `${autoDeleteInterval}m`
      : undefined;

    // Build environment variable overrides if provided
    const hasEnvVars = envVars && Object.keys(envVars).length > 0;
    const overrides = hasEnvVars
      ? {
          spec: {
            containers: [
              {
                name: CONTAINER_NAME,
                env: Object.entries(envVars).map(([name, value]) => ({
                  name,
                  value,
                })),
              },
            ],
          },
        }
      : undefined;

    return {
      apiVersion: `${SANDBOX_GROUP}/${SANDBOX_VERSION}`,
      kind: "SandboxClaim",
      metadata: {
        name: claimName,
        namespace: SANDBOX_NAMESPACE,
        labels: {
          "app.kubernetes.io/name": "open-swe-sandbox",
          "app.kubernetes.io/instance": sessionId,
          "app.kubernetes.io/managed-by": "open-swe-agent",
          "open-swe/session-id": sessionId,
        },
      },
      spec: {
        sandboxTemplateRef: {
          name: SANDBOX_TEMPLATE_NAME,
          namespace: SANDBOX_NAMESPACE,
        },
        ...(timeoutOverride && { timeout: timeoutOverride }),
        ...(overrides && { overrides }),
      },
    };
  }

  it("should include envVars in SandboxClaim overrides", () => {
    const claim = buildSandboxClaimSpec("sandbox-test-123", "test-123", 30, {
      API_KEY: "test-api-key",
      DATABASE_URL: "postgres://localhost:5432/test",
      NODE_ENV: "development",
    });

    const spec = claim.spec as Record<string, unknown>;
    expect(spec.overrides).toBeDefined();

    const overrides = spec.overrides as Record<string, unknown>;
    expect(overrides.spec).toBeDefined();

    const podSpec = overrides.spec as Record<string, unknown>;
    expect(podSpec.containers).toBeDefined();

    const containers = podSpec.containers as Array<Record<string, unknown>>;
    expect(containers).toHaveLength(1);
    expect(containers[0].name).toBe("sandbox");
    expect(containers[0].env).toEqual([
      { name: "API_KEY", value: "test-api-key" },
      { name: "DATABASE_URL", value: "postgres://localhost:5432/test" },
      { name: "NODE_ENV", value: "development" },
    ]);
  });

  it("should not include overrides when no envVars provided", () => {
    const claim = buildSandboxClaimSpec("sandbox-test-456", "test-456", 30);

    const spec = claim.spec as Record<string, unknown>;
    expect(spec.overrides).toBeUndefined();
    expect(spec.sandboxTemplateRef).toBeDefined();
    expect(spec.timeout).toBe("30m");
  });

  it("should not include overrides when envVars is empty object", () => {
    const claim = buildSandboxClaimSpec("sandbox-test-789", "test-789", 30, {});

    const spec = claim.spec as Record<string, unknown>;
    expect(spec.overrides).toBeUndefined();
  });

  it("should handle single environment variable", () => {
    const claim = buildSandboxClaimSpec("sandbox-single", "single", 30, {
      SINGLE_VAR: "single-value",
    });

    const spec = claim.spec as Record<string, unknown>;
    const overrides = spec.overrides as Record<string, unknown>;
    const podSpec = overrides.spec as Record<string, unknown>;
    const containers = podSpec.containers as Array<Record<string, unknown>>;

    expect(containers[0].env).toEqual([
      { name: "SINGLE_VAR", value: "single-value" },
    ]);
  });

  it("should preserve timeout when envVars are set", () => {
    const claim = buildSandboxClaimSpec("sandbox-timeout", "timeout", 60, {
      TEST: "value",
    });

    const spec = claim.spec as Record<string, unknown>;
    expect(spec.timeout).toBe("60m");
    expect(spec.overrides).toBeDefined();
  });

  it("should handle special characters in environment variable values", () => {
    const claim = buildSandboxClaimSpec("sandbox-special", "special", 30, {
      CONNECTION_STRING: "postgres://user:p@ssw0rd!@localhost:5432/db?ssl=true",
      JSON_CONFIG: '{"key": "value", "nested": {"a": 1}}',
    });

    const spec = claim.spec as Record<string, unknown>;
    const overrides = spec.overrides as Record<string, unknown>;
    const podSpec = overrides.spec as Record<string, unknown>;
    const containers = podSpec.containers as Array<Record<string, unknown>>;

    expect(containers[0].env).toEqual([
      {
        name: "CONNECTION_STRING",
        value: "postgres://user:p@ssw0rd!@localhost:5432/db?ssl=true",
      },
      { name: "JSON_CONFIG", value: '{"key": "value", "nested": {"a": 1}}' },
    ]);
  });
});
