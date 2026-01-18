import { auth } from "@/app/(auth)/auth";
import {
  getChatsByUserId,
  getChatById,
  getMessagesByChatId,
  getAgentStateByChatId,
  deleteChatById,
} from "@/lib/db/queries";

// Check if we're in development mode - allow unauthenticated access
// This is true when either:
// 1. AUTH_SECRET or POSTGRES_URL is not set (no auth/db)
// 2. NODE_ENV is development (local dev with db but no user login)
const isDevelopmentMode =
  !process.env.AUTH_SECRET ||
  !process.env.POSTGRES_URL ||
  process.env.NODE_ENV === "development";

export async function GET(request: Request) {
  try {
    // Check if database is available
    const hasDatabase = !!process.env.POSTGRES_URL;

    // In development mode without database, return empty data
    if (!hasDatabase) {
      const { searchParams } = new URL(request.url);
      const chatId = searchParams.get("chatId");

      if (chatId) {
        return new Response(
          JSON.stringify({ chat: null, messages: [], agentState: null }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ chats: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    const session = await auth();

    // In development mode, allow unauthenticated access
    if (!session?.user && !isDevelopmentMode) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    // Use a default user ID in development mode when not authenticated
    const DEV_USER_ID = "00000000-0000-0000-0000-000000000001";
    const userId = session?.user?.id || DEV_USER_ID;

    const { searchParams } = new URL(request.url);
    const chatId = searchParams.get("chatId");

    if (chatId) {
      // Get specific chat with messages
      const chat = await getChatById({ id: chatId });

      if (!chat) {
        return new Response(JSON.stringify({ error: "Chat not found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }

      // Verify ownership (skip in development mode)
      if (!isDevelopmentMode && chat.userId !== userId) {
        return new Response(JSON.stringify({ error: "Forbidden" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        });
      }

      const [messages, agentState] = await Promise.all([
        getMessagesByChatId({ id: chatId }),
        getAgentStateByChatId(chatId),
      ]);

      return new Response(
        JSON.stringify({
          chat,
          messages,
          agentState,
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    // Get all chats for the user (or all chats in dev mode)
    const chats = isDevelopmentMode
      ? await getChatsByUserId(userId) // Will return empty if dev-user doesn't exist
      : await getChatsByUserId(userId);

    return new Response(JSON.stringify({ chats }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("History API error:", error);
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

export async function DELETE(request: Request) {
  try {
    const session = await auth();

    if (!session?.user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    const { searchParams } = new URL(request.url);
    const chatId = searchParams.get("chatId");

    if (!chatId) {
      return new Response(JSON.stringify({ error: "chatId is required" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const chat = await getChatById({ id: chatId });

    if (!chat) {
      return new Response(JSON.stringify({ error: "Chat not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }

    // Verify ownership
    if (chat.userId !== session.user.id) {
      return new Response(JSON.stringify({ error: "Forbidden" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });
    }

    const deletedChat = await deleteChatById({ id: chatId });

    return new Response(JSON.stringify({ deleted: deletedChat }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("History API delete error:", error);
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
