import { auth } from "@/app/(auth)/auth";

export const maxDuration = 60;

// Backend agent URL - defaults to localhost for development
const AGENT_API_URL = process.env.AGENT_API_URL || "http://localhost:2024";

export async function POST(request: Request) {
  try {
    const session = await auth();

    if (!session?.user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    const body = await request.json();

    // Proxy the request to the backend agent
    const response = await fetch(`${AGENT_API_URL}/api/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        // Pass user info to backend
        "X-User-Id": session.user.id,
        "X-GitHub-Login": session.user.githubLogin || "",
        // Pass GitHub access token if available
        ...(session.user.accessToken && {
          Authorization: `Bearer ${session.user.accessToken}`,
        }),
      },
      body: JSON.stringify({
        ...body,
        // Include user info in the body as well for flexibility
        userId: session.user.id,
        githubLogin: session.user.githubLogin,
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      return new Response(error, {
        status: response.status,
        headers: { "Content-Type": "application/json" },
      });
    }

    // Stream the response back to the client
    return new Response(response.body, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  } catch (error) {
    console.error("Chat API proxy error:", error);
    return new Response(
      JSON.stringify({
        error: error instanceof Error ? error.message : "Unknown error",
      }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      },
    );
  }
}
