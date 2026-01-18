/**
 * Feature flags for gradual migration from LangGraph to AI SDK
 */

/**
 * Check if AI SDK mode is enabled
 * Uses NEXT_PUBLIC_USE_AI_SDK environment variable
 * @returns true if AI SDK mode should be used, false for LangGraph mode
 */
export function useAISDKMode(): boolean {
  return process.env.NEXT_PUBLIC_USE_AI_SDK === "true";
}

/**
 * Server-side check for AI SDK mode
 * Can be used in server components and API routes
 */
export function isAISDKEnabled(): boolean {
  return process.env.NEXT_PUBLIC_USE_AI_SDK === "true";
}
