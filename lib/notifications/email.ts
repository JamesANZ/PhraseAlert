/**
 * @title Watch notification and weekly digest emails
 * @notice Sends alert emails and weekly digest emails via Resend.
 * @dev Recipient is the Google signup address on `user.email`. Soft-fails if RESEND_API_KEY is missing.
 */
import { Resend } from "resend";
import { getPublicAppUrl } from "@/lib/billing/stripe";
import type {
  CollectiveDigestItem,
  PersonalDigestItem,
  UserWeeklyDigest,
} from "@/lib/digest";
import {
  formatFindingsEmailHtml,
  formatFindingsEmailText,
  softTruncate,
  type WatchFindings,
} from "@/lib/findings";

function getResend(): Resend | null {
  const key = process.env.RESEND_API_KEY;
  if (!key) return null;
  return new Resend(key);
}

function fromAddress(): string {
  return process.env.EMAIL_FROM ?? "PhraseAlert <onboarding@resend.dev>";
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * @notice Email the user that their watch found confirming evidence.
 * @param email Destination address (Google signup email).
 * @param findings Shared findings payload (same content as the dashboard detail page).
 */
export async function sendWatchTriggeredEmail(
  email: string,
  findings: WatchFindings,
): Promise<void> {
  const resend = getResend();
  if (!resend) {
    console.warn("[notify] RESEND_API_KEY missing; skip watch email");
    return;
  }

  const detailUrl = `${getPublicAppUrl()}/watches/${findings.watchId}`;

  await resend.emails.send({
    from: fromAddress(),
    to: email,
    subject: `Alert triggered: ${findings.rawInput.slice(0, 80)}`,
    text: formatFindingsEmailText(findings, detailUrl),
    html: formatFindingsEmailHtml(findings, detailUrl),
  });
}

function formatPersonalDigestItemText(
  item: PersonalDigestItem,
  appUrl: string,
): string {
  const lines = [
    `- [${item.kind === "triggered" ? "TRIGGERED" : "FINDINGS"}] ${item.rawInput}`,
    `  ${item.statusNote}`,
    `  ${item.summary}`,
  ];
  if (item.topSource) {
    const meta = [
      item.topSource.domain,
      item.topSource.claimedValue
        ? `Claimed: ${item.topSource.claimedValue}`
        : "",
      item.topSource.eventDate ? `Event date: ${item.topSource.eventDate}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    lines.push(`  Source: ${meta} (${item.topSource.url})`);
  }
  lines.push(`  View alert: ${appUrl}/watches/${item.watchId}`);
  return lines.join("\n");
}

function formatCollectiveDigestItemText(item: CollectiveDigestItem): string {
  const tags = [
    ...item.matchedEntities,
    item.category && !item.matchedEntities.includes(item.category)
      ? item.category
      : "",
  ]
    .filter(Boolean)
    .join(" · ");

  const lines = [
    `- ${item.headline}${tags ? ` [${tags}]` : ""}`,
    `  Source: ${item.primarySource.domain} (${item.primarySource.url})`,
  ];
  if (item.primarySource.passage) {
    lines.push(`  "${softTruncate(item.primarySource.passage, 260)}"`);
  }
  const facts = [
    item.primarySource.claimedValue
      ? `Claimed: ${item.primarySource.claimedValue}`
      : "",
    item.primarySource.eventDate
      ? `Event date: ${item.primarySource.eventDate}`
      : "",
    item.corroboratingDomains.length > 0
      ? `Also reported on ${item.corroboratingDomains.join(", ")}`
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
  if (facts) {
    lines.push(`  ${facts}`);
  }
  return lines.join("\n");
}

/**
 * @notice Format the weekly digest as plain text (omitting empty sections).
 */
export function formatWeeklyDigestEmailText(
  digest: UserWeeklyDigest,
  unsubscribeUrl: string,
  appUrl: string = getPublicAppUrl(),
): string {
  const sections: string[] = ["Here is your weekly PhraseAlert update."];

  const personalItems = [
    ...digest.personal.triggered,
    ...digest.personal.findings,
  ];
  if (personalItems.length > 0) {
    sections.push(
      [
        "YOUR ALERTS THIS WEEK",
        ...personalItems.map((item) =>
          formatPersonalDigestItemText(item, appUrl),
        ),
      ].join("\n\n"),
    );
  }

  if (digest.collective.length > 0) {
    sections.push(
      [
        "RELATED FINDINGS ACROSS PHRASEALERT",
        "Confirmed public updates from other alerts related to topics you watch:",
        ...digest.collective.map(formatCollectiveDigestItemText),
      ].join("\n\n"),
    );
  }

  sections.push(
    [
      `Manage your alerts: ${appUrl}/watches`,
      `Unsubscribe from weekly digests: ${unsubscribeUrl}`,
    ].join("\n"),
  );

  return sections.join("\n\n---\n\n");
}

function renderPersonalItemHtml(
  item: PersonalDigestItem,
  appUrl: string,
): string {
  const isTriggered = item.kind === "triggered";
  const badgeBg = isTriggered ? "#dcfce7" : "#fef3c7";
  const badgeColor = isTriggered ? "#166534" : "#92400e";
  const badgeText = isTriggered ? "Triggered" : "Findings";
  const detailUrl = `${appUrl}/watches/${encodeURIComponent(item.watchId)}`;

  const sourceBlock = item.topSource
    ? `<div style="margin-top:8px;font-size:13px;color:#4b5563;">
        <a href="${escapeHtml(item.topSource.url)}" style="color:#2563eb;text-decoration:none;font-weight:500;">${escapeHtml(item.topSource.domain)}</a>
        ${item.topSource.claimedValue ? ` · Claimed: ${escapeHtml(item.topSource.claimedValue)}` : ""}
        ${item.topSource.eventDate ? ` · Event date: ${escapeHtml(item.topSource.eventDate)}` : ""}
      </div>`
    : "";

  return `<div style="padding:14px 16px;margin:0 0 12px;border:1px solid #e5e7eb;border-radius:10px;background:#f9fafb;">
    <div style="margin-bottom:6px;">
      <span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;background:${badgeBg};color:${badgeColor};">${badgeText}</span>
      <span style="margin-left:6px;font-size:12px;color:#6b7280;">${escapeHtml(item.statusNote)}</span>
    </div>
    <div style="font-size:15px;font-weight:600;color:#111827;line-height:1.4;">
      <a href="${escapeHtml(detailUrl)}" style="color:#111827;text-decoration:none;">${escapeHtml(item.rawInput)}</a>
    </div>
    <p style="margin:6px 0 0;font-size:14px;color:#374151;line-height:1.5;">${escapeHtml(item.summary)}</p>
    ${sourceBlock}
  </div>`;
}

function renderCollectiveItemHtml(item: CollectiveDigestItem): string {
  const tags = [
    ...item.matchedEntities,
    item.category && !item.matchedEntities.includes(item.category)
      ? item.category
      : "",
  ]
    .filter(Boolean)
    .join(" · ");

  const tagHtml = tags
    ? `<div style="margin-bottom:4px;font-size:11px;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;color:#6b7280;">${escapeHtml(tags)}</div>`
    : "";

  const passageHtml = item.primarySource.passage
    ? `<p style="margin:6px 0 0;font-size:14px;color:#374151;line-height:1.5;">${escapeHtml(softTruncate(item.primarySource.passage, 260))}</p>`
    : "";

  const metaParts = [
    item.primarySource.claimedValue
      ? `Claimed: ${escapeHtml(item.primarySource.claimedValue)}`
      : "",
    item.primarySource.eventDate
      ? `Event date: ${escapeHtml(item.primarySource.eventDate)}`
      : "",
    item.corroboratingDomains.length > 0
      ? `Also on ${escapeHtml(item.corroboratingDomains.join(", "))}`
      : "",
  ].filter(Boolean);

  return `<div style="padding:14px 16px;margin:0 0 12px;border:1px solid #e5e7eb;border-radius:10px;background:#ffffff;">
    ${tagHtml}
    <div style="font-size:15px;font-weight:600;line-height:1.4;">
      <a href="${escapeHtml(item.primarySource.url)}" style="color:#111827;text-decoration:none;">${escapeHtml(item.headline)}</a>
    </div>
    <div style="margin-top:4px;font-size:13px;color:#6b7280;">
      <a href="${escapeHtml(item.primarySource.url)}" style="color:#2563eb;text-decoration:none;">${escapeHtml(item.primarySource.domain)}</a>
      ${metaParts.length > 0 ? ` · ${metaParts.join(" · ")}` : ""}
    </div>
    ${passageHtml}
  </div>`;
}

/**
 * @notice Format the weekly digest as HTML (omitting empty sections).
 */
export function formatWeeklyDigestEmailHtml(
  digest: UserWeeklyDigest,
  unsubscribeUrl: string,
  appUrl: string = getPublicAppUrl(),
): string {
  const personalItems = [
    ...digest.personal.triggered,
    ...digest.personal.findings,
  ];

  const personalSectionHtml =
    personalItems.length > 0
      ? `<h2 style="margin:24px 0 10px;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#6b7280;">Your Alerts This Week</h2>
         ${personalItems.map((item) => renderPersonalItemHtml(item, appUrl)).join("")}`
      : "";

  const collectiveSectionHtml =
    digest.collective.length > 0
      ? `<h2 style="margin:24px 0 6px;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#6b7280;">Related Findings Across PhraseAlert</h2>
         <p style="margin:0 0 12px;color:#6b7280;font-size:13px;line-height:1.5;">Confirmed public updates from other alerts matching topics you watch:</p>
         ${digest.collective.map(renderCollectiveItemHtml).join("")}`
      : "";

  return `<!DOCTYPE html>
<html>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
  <div style="max-width:560px;margin:24px auto;padding:28px 24px;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;">
    <p style="margin:0 0 4px;font-size:12px;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;color:#6b7280;">PhraseAlert Weekly Digest</p>
    <h1 style="margin:0 0 16px;font-size:20px;color:#111827;line-height:1.3;">Your weekly alert &amp; topic update</h1>

    ${personalSectionHtml}
    ${collectiveSectionHtml}

    <p style="margin:24px 0 0;">
      <a href="${escapeHtml(`${appUrl}/watches`)}" style="display:inline-block;padding:10px 16px;background:#111827;color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">View my alerts</a>
    </p>
    <hr style="margin:24px 0 16px;border:0;border-top:1px solid #e5e7eb;" />
    <p style="margin:0;color:#9ca3af;font-size:12px;line-height:1.5;">
      You are receiving this weekly digest because you have alerts on PhraseAlert.
      <a href="${escapeHtml(unsubscribeUrl)}" style="color:#6b7280;text-decoration:underline;">Unsubscribe from weekly digests</a>.
    </p>
  </div>
</body>
</html>`;
}

/**
 * @notice Build a concise subject line for the weekly digest email.
 */
export function buildWeeklyDigestSubject(digest: UserWeeklyDigest): string {
  const triggeredCount = digest.personal.triggered.length;
  const findingsCount = digest.personal.findings.length;
  const collectiveCount = digest.collective.length;

  if (triggeredCount > 0 && collectiveCount > 0) {
    return `Weekly digest: ${triggeredCount} triggered alert${triggeredCount === 1 ? "" : "s"} + ${collectiveCount} related update${collectiveCount === 1 ? "" : "s"}`;
  }
  if (triggeredCount > 0) {
    return `Weekly digest: ${triggeredCount} alert${triggeredCount === 1 ? "" : "s"} triggered this week`;
  }
  if (findingsCount > 0 && collectiveCount > 0) {
    return `Weekly digest: new findings on your alerts + ${collectiveCount} related update${collectiveCount === 1 ? "" : "s"}`;
  }
  if (findingsCount > 0) {
    return `Weekly digest: new findings on ${findingsCount} alert${findingsCount === 1 ? "" : "s"}`;
  }
  const topEntity = digest.collective[0]?.matchedEntities[0];
  if (topEntity) {
    return `Weekly digest: ${collectiveCount} update${collectiveCount === 1 ? "" : "s"} related to ${topEntity}`;
  }
  return `PhraseAlert weekly digest: ${collectiveCount} related update${collectiveCount === 1 ? "" : "s"}`;
}

/**
 * @notice Send the weekly digest email with RFC 8058 one-click unsubscribe headers.
 */
export async function sendWeeklyDigestEmail(
  email: string,
  digest: UserWeeklyDigest,
  unsubscribeUrl: string,
): Promise<void> {
  const resend = getResend();
  if (!resend) {
    console.warn("[digest] RESEND_API_KEY missing; skip weekly digest email");
    return;
  }

  const appUrl = getPublicAppUrl();
  await resend.emails.send({
    from: fromAddress(),
    to: email,
    subject: buildWeeklyDigestSubject(digest),
    text: formatWeeklyDigestEmailText(digest, unsubscribeUrl, appUrl),
    html: formatWeeklyDigestEmailHtml(digest, unsubscribeUrl, appUrl),
    headers: {
      "List-Unsubscribe": `<${unsubscribeUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  });
}
