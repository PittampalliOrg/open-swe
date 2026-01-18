import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";

// Initialize providers with optional base URLs for proxies
const anthropic = createAnthropic({
  baseURL: process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com",
  apiKey: process.env.ANTHROPIC_API_KEY,
});

const openai = createOpenAI({
  baseURL: process.env.OPENAI_BASE_URL || "https://api.openai.com/v1",
  apiKey: process.env.OPENAI_API_KEY,
});

const google = createGoogleGenerativeAI({
  baseURL:
    process.env.GOOGLE_BASE_URL ||
    "https://generativelanguage.googleapis.com/v1beta",
  apiKey: process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY,
});

// Model ID format: "provider/model-name" (e.g., "anthropic/claude-sonnet-4-20250514")
function getProviderModel(modelId: string) {
  const [provider, ...modelParts] = modelId.split("/");
  const model = modelParts.join("/");

  switch (provider) {
    case "anthropic":
      return anthropic(model);
    case "openai":
      return openai(model);
    case "google":
      return google(model);
    case "xai":
      // xAI uses OpenAI-compatible API
      return openai(model);
    default:
      throw new Error(
        `Unknown provider: ${provider}. Supported: anthropic, openai, google, xai`,
      );
  }
}

export function getLanguageModel(modelId: string) {
  return getProviderModel(modelId);
}

// Default model for the agent
export const DEFAULT_MODEL = "anthropic/claude-sonnet-4-20250514";
