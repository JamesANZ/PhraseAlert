/**
 * @title GET|PUT /api/billing/webhook
 * @notice Read or update the Max outbound trigger webhook URL.
 * @custom:auth Required session
 */
import { NextResponse } from "next/server";
import { requireUserId } from "@/lib/auth/session";
import {
  getBillingStatus,
  getEffectivePlan,
  getUser,
  planAllowsWebhook,
  setUserWebhook,
} from "@/lib/billing/entitlements";
import { initDb } from "@/lib/db";
import {
  WebhookPutBodySchema,
  maskWebhookSecret,
  resolveWebhookSave,
  sendTestWebhook,
} from "@/lib/notifications/webhook";

export async function GET() {
  try {
    await initDb();
    const userId = await requireUserId();
    const user = await getUser(userId);
    const status = await getBillingStatus(userId);
    if (!user || !status) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.json({
      webhookUrl: status.webhookUrl,
      webhookSecretMasked: user.webhookSecret
        ? maskWebhookSecret(user.webhookSecret)
        : null,
      webhookAllowed: planAllowsWebhook(status.effectivePlan),
      effectivePlan: status.effectivePlan,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed";
    const status = message === "Unauthorized" ? 401 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}

export async function PUT(request: Request) {
  try {
    await initDb();
    const userId = await requireUserId();
    const user = await getUser(userId);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const effectivePlan = getEffectivePlan(user);
    if (!planAllowsWebhook(effectivePlan)) {
      return NextResponse.json(
        { error: "Webhooks are available on the Max plan" },
        { status: 403 },
      );
    }

    const parsed = WebhookPutBodySchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Enter a valid HTTPS webhook URL" },
        { status: 400 },
      );
    }

    const resolved = resolveWebhookSave({
      url: parsed.data.url,
      rotateSecret: parsed.data.rotateSecret,
      existingUrl: user.webhookUrl ?? null,
      existingSecret: user.webhookSecret ?? null,
    });
    if (!resolved.ok) {
      return NextResponse.json({ error: resolved.error }, { status: 400 });
    }

    await setUserWebhook(userId, resolved.url, resolved.secret);

    if (parsed.data.sendTest && resolved.url && resolved.secret) {
      await sendTestWebhook(resolved.url, resolved.secret);
    }

    return NextResponse.json({
      webhookUrl: resolved.url,
      webhookSecret: resolved.secret,
      webhookSecretMasked: resolved.secret
        ? maskWebhookSecret(resolved.secret)
        : null,
      generatedSecret: resolved.generatedSecret,
      ok: true,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed";
    const status = message === "Unauthorized" ? 401 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
