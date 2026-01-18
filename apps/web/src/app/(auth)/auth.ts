import NextAuth, { type DefaultSession } from "next-auth";
import type { DefaultJWT } from "next-auth/jwt";
import GitHub from "next-auth/providers/github";
import { getUserByGithubId, createUser, updateUser } from "@/lib/db/queries";

declare module "next-auth" {
  interface Session extends DefaultSession {
    user: {
      id: string;
      githubId: string;
      githubLogin: string;
      accessToken?: string;
    } & DefaultSession["user"];
  }

  interface User {
    id?: string;
    githubId?: string;
    githubLogin?: string;
  }
}

declare module "next-auth/jwt" {
  interface JWT extends DefaultJWT {
    id: string;
    githubId: string;
    githubLogin: string;
    accessToken?: string;
  }
}

export const {
  handlers: { GET, POST },
  auth,
  signIn,
  signOut,
} = NextAuth({
  providers: [
    GitHub({
      clientId: process.env.GITHUB_CLIENT_ID ?? "",
      clientSecret: process.env.GITHUB_CLIENT_SECRET ?? "",
      authorization: {
        params: {
          scope: "read:user user:email repo",
        },
      },
    }),
  ],
  callbacks: {
    async jwt({ token, account, profile }) {
      if (account && profile) {
        // On sign in, store the GitHub access token and user info
        token.accessToken = account.access_token;
        token.githubId = profile.id?.toString() ?? "";
        token.githubLogin = (profile as { login?: string }).login ?? "";

        // Create or update user in database
        try {
          const existingUser = await getUserByGithubId(token.githubId);
          if (existingUser) {
            // Update existing user
            const updatedUser = await updateUser(existingUser.id, {
              email: token.email ?? undefined,
              githubLogin: token.githubLogin,
              name: token.name ?? undefined,
              image: token.picture ?? undefined,
            });
            token.id = updatedUser?.id ?? existingUser.id;
          } else {
            // Create new user
            const newUser = await createUser({
              email: token.email ?? undefined,
              githubId: token.githubId,
              githubLogin: token.githubLogin,
              name: token.name ?? undefined,
              image: token.picture ?? undefined,
            });
            token.id = newUser.id;
          }
        } catch (error) {
          console.error("Error creating/updating user:", error);
          // Generate a temporary ID if database operation fails
          token.id = `temp-${token.githubId}`;
        }
      }

      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.id;
        session.user.githubId = token.githubId;
        session.user.githubLogin = token.githubLogin;
        session.user.accessToken = token.accessToken;
      }
      return session;
    },
  },
  pages: {
    signIn: "/login",
  },
  session: {
    strategy: "jwt",
  },
});
