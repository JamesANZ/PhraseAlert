import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {} }));

import {
  isMasterAccount,
  isMasterRedditAccount,
  MASTER_ACCOUNT_EMAILS,
  MASTER_REDDIT_USERNAMES,
} from "@/lib/constants";
import { isUnclaimedTwitterEmail } from "@/lib/twitter/format";
import {
  buildUnclaimedRedditEmail,
  isUnclaimedRedditEmail,
  normalizeRedditUsername,
} from "./users";

describe("lib/reddit/users helpers", () => {
  it("normalizes Reddit usernames", () => {
    expect(normalizeRedditUsername(" u/PhraseAlertBot ")).toBe("phrasealertbot");
    expect(normalizeRedditUsername("/u/Some_User")).toBe("some_user");
    expect(normalizeRedditUsername("Hello World!")).toBe("helloworld");
  });

  it("builds a shadow email on the unclaimed domain", () => {
    const email = buildUnclaimedRedditEmail("u/PhraseAlertBot");
    expect(email).toBe(
      "reddit_phrasealertbot@unclaimed.phrasealert.internal",
    );
    expect(isUnclaimedRedditEmail(email)).toBe(true);
    expect(isUnclaimedTwitterEmail(email)).toBe(true);
    expect(isUnclaimedRedditEmail("alerts@phrasealert.com")).toBe(false);
  });

  it("treats the official bot username and shadow email as master", () => {
    expect(MASTER_REDDIT_USERNAMES).toContain("phrasealertbot");
    expect(isMasterRedditAccount({ redditUsername: "u/PhraseAlertBot" })).toBe(
      true,
    );
    expect(isMasterRedditAccount({ redditUsername: "/u/phrasealertbot" })).toBe(
      true,
    );
    expect(isMasterRedditAccount({ redditUsername: "someone" })).toBe(false);
    expect(
      MASTER_ACCOUNT_EMAILS.includes(
        "reddit_phrasealertbot@unclaimed.phrasealert.internal",
      ),
    ).toBe(true);
    expect(
      isMasterAccount(
        "reddit_phrasealertbot@unclaimed.phrasealert.internal",
      ),
    ).toBe(true);
  });
});
