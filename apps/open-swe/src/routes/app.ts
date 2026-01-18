import { Hono } from "hono";
import { cors } from "hono/cors";
import { unifiedWebhookHandler } from "./github/unified-webhook.js";
import { chatApp } from "./chat/route.js";

export const app = new Hono();

// Enable CORS for frontend access
app.use(
  "/api/*",
  cors({
    origin: [
      "http://localhost:3000",
      "http://localhost:3001",
      process.env.FRONTEND_URL || "",
    ].filter(Boolean),
    credentials: true,
  }),
);

// Chat API route (Vercel AI SDK)
app.route("/api/chat", chatApp);

// GitHub webhook handler
app.post("/webhooks/github", unifiedWebhookHandler);
