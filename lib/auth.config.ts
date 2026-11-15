import type { NextAuthConfig } from "next-auth";
import Google from "next-auth/providers/google";
import Twitter from "next-auth/providers/twitter";
import { edgeAuthConfig } from "@/lib/auth.config.edge";
import {
  buildUnclaimedTwitterEmail,
  mergeTwitterIntoUser,
  normalizeTwitterHandle,
} from "@/lib/twitter/users";

export function isTwitterAuthConfigured(): boolean {
  return Boolean(
    process.env.TWITTER_CLIENT_ID && process.env.TWITTER_CLIENT_SECRET,
  );
}

export const serverAuthConfig = {
  ...edgeAuthConfig,
  providers: [
    Google({
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
    }),
    ...(isTwitterAuthConfigured()
      ? [
          Twitter({
            clientId: process.env.TWITTER_CLIENT_ID!,
            clientSecret: process.env.TWITTER_CLIENT_SECRET!,
            profile(rawProfile) {
              const data = (
                rawProfile as {
                  data?: {
                    id?: string;
                    name?: string;
                    username?: string;
                    profile_image_url?: string;
                  };
                }
              )?.data;
              const id = String(data?.id ?? "");
              const username = normalizeTwitterHandle(
                data?.username ?? `user_${id}`,
              );
              return {
                id,
                name: data?.name ?? `@${username}`,
                email: buildUnclaimedTwitterEmail(id),
                image: data?.profile_image_url ?? null,
              };
            },
          }),
        ]
      : []),
  ],
  callbacks: {
    async signIn({ user, account, profile }) {
      if (account?.provider === "twitter" && user?.id) {
        const data = (
          profile as {
            data?: { id?: string; username?: string };
          } | null
        )?.data;
        const twitterId = String(account.providerAccountId || data?.id || "");
        const twitterHandle = normalizeTwitterHandle(
          data?.username || user.name || `user_${twitterId}`,
        );
        if (twitterId && twitterHandle) {
          try {
            await mergeTwitterIntoUser({
              targetUserId: user.id,
              twitterId,
              twitterHandle,
            });
          } catch (err) {
            console.error("[auth] failed to merge X shadow account on signIn", {
              userId: user.id,
              twitterId,
              err,
            });
          }
        }
      }
      return true;
    },
    jwt({ token, user }) {
      if (user) {
        token.sub = user.id;
      }
      return token;
    },
    session({ session, token }) {
      if (session.user && token.sub) {
        session.user.id = token.sub;
      }
      return session;
    },
  },
} satisfies NextAuthConfig;
