import { EXPIRY_REMINDER_DAYS, isMasterAccount } from "@/lib/constants";
import {
  listExpiredPaidUsers,
  listUsersNeedingExpiryReminders,
} from "@/lib/billing/entitlements";
import { downgradeUser } from "@/lib/billing/subscriptions";
import {
  sendDowngradeEmail,
  sendExpiryReminderEmail,
} from "@/lib/billing/email";
import {
  hasProcessedEvent,
  recordBillingEvent,
} from "@/lib/billing/subscriptions";

export async function runBillingMaintenance(now = Date.now()): Promise<{
  reminders: number;
  downgraded: number;
}> {
  let reminders = 0;
  let downgraded = 0;

  const needingReminders = await listUsersNeedingExpiryReminders(
    EXPIRY_REMINDER_DAYS,
    now,
  );

  for (const user of needingReminders) {
    if (!user.email || !user.planPeriodEnd) continue;
    const eventId = `reminder_${user.id}_${user.daysLeft}_${user.planPeriodEnd.getTime()}`;
    if (await hasProcessedEvent(eventId)) continue;

    await sendExpiryReminderEmail(
      user.email,
      user.daysLeft,
      user.planPeriodEnd,
      user.plan === "max" ? "max" : "plus",
    );
    await recordBillingEvent(
      eventId,
      "stripe",
      `expiry_reminder_${user.daysLeft}d`,
    );
    reminders += 1;
  }

  const expired = await listExpiredPaidUsers(now);
  for (const user of expired) {
    if (isMasterAccount(user.email)) continue;
    const { paused } = await downgradeUser(user.id);
    if (user.email) {
      await sendDowngradeEmail(user.email, paused);
    }
    await recordBillingEvent(
      `downgrade_${user.id}_${now}`,
      "stripe",
      "plan_expired",
    );
    downgraded += 1;
  }

  return { reminders, downgraded };
}
