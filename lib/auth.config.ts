import type { NextAuthConfig } from "next-auth";
import { customFetch } from "next-auth";
import Google from "next-auth/providers/google";
import Reddit from "next-auth/providers/reddit";
import Twitter from "next-auth/providers/twitter";
import { edgeAuthConfig } from "@/lib/auth.config.edge";
import { redditUserAgent } from "@/lib/reddit/format";
import {
  buildUnclaimedRedditEmail,
  mergeRedditIntoUser,
  normalizeRedditUsername,
} from "@/lib/reddit/users";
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

export function isRedditAuthConfigured(): boolean {
  return Boolean(
    process.env.REDDIT_CLIENT_ID && process.env.REDDIT_CLIENT_SECRET,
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
    ...(isRedditAuthConfigured()
      ? [
          Reddit({
            clientId: process.env.REDDIT_CLIENT_ID!,
            clientSecret: process.env.REDDIT_CLIENT_SECRET!,
            [customFetch]: async (input, init) => {
              const headers = new Headers(init?.headers);
              if (!headers.has("User-Agent")) {
                headers.set("User-Agent", redditUserAgent());
              }
              return fetch(input, { ...init, headers });
            },
            userinfo: {
              url: "https://oauth.reddit.com/api/v1/me",
              async request({
                tokens,
              }: {
                tokens: { access_token?: string };
              }) {
                const response = await fetch(
                  "https://oauth.reddit.com/api/v1/me",
                  {
                    headers: {
                      Authorization: `Bearer ${tokens.access_token}`,
                      "User-Agent": redditUserAgent(),
                    },
                  },
                );
                return (await response.json()) as {
                  id?: string;
                  name?: string;
                  icon_img?: string;
                };
              },
            },
            profile(profile) {
              const username = normalizeRedditUsername(profile.name ?? "");
              return {
                id: String(profile.id ?? ""),
                name: profile.name ?? `u/${username}`,
                email: username
                  ? buildUnclaimedRedditEmail(username)
                  : null,
                image: profile.icon_img ?? null,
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
      if (account?.provider === "reddit" && user?.id) {
        const raw = profile as { id?: string; name?: string } | null;
        const redditId = String(account.providerAccountId || raw?.id || "");
        const redditUsername = normalizeRedditUsername(
          raw?.name || user.name || "",
        );
        if (redditId && redditUsername) {
          try {
            await mergeRedditIntoUser({
              targetUserId: user.id,
              redditId,
              redditUsername,
            });
          } catch (err) {
            console.error(
              "[auth] failed to merge Reddit shadow account on signIn",
              {
                userId: user.id,
                redditId,
                err,
              },
            );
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
