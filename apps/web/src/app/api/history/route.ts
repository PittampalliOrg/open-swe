import { auth } from "@/app/(auth)/auth";
import {
  getChatsByUserId,
  getChatById,
  getMessagesByChatId,
  getAgentStateByChatId,
  deleteChatById,
} from "@/lib/db/queries";

// Check if we're in development mode without full auth/db setup
const isDevelopmentMode = !process.env.AUTH_SECRET || !process.env.POSTGRES_URL;

export async function GET(request: Request) {
  try {
    // In development mode without auth/db, return empty data
    if (isDevelopmentMode) {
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

    if (!session?.user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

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

      // Verify ownership
      if (chat.userId !== session.user.id) {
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

    // Get all chats for the user
    const chats = await getChatsByUserId(session.user.id);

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
