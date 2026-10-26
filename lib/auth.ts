/**
 * @title NextAuth server configuration
 * @notice Auth.js setup with Drizzle adapter and Postgres user/session tables.
 * @dev Exports handlers, auth, signIn, signOut. Schema is migrated at deploy time.
 */
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import NextAuth from "next-auth";
import { serverAuthConfig } from "@/lib/auth.config";
import { db } from "@/lib/db";
import {
  accounts,
  authUsers,
  sessions,
  verificationTokens,
} from "@/lib/db/schema";

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...serverAuthConfig,
  adapter: DrizzleAdapter(db, {
    usersTable: authUsers,
    accountsTable: accounts,
    sessionsTable: sessions,
    verificationTokensTable: verificationTokens,
  }),
});
