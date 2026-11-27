import { Bell } from "lucide-react";

import {
  NotificationCentre,
  type CentreNotification,
} from "@/components/notifications/NotificationCentre";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { requirePagePermission } from "@/lib/auth/page-guard";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { formatDate } from "@/lib/format";
import { listNotifications } from "@/lib/repos/notifications";

export const metadata = { title: "Notifications" };

/**
 * Notification centre: every notification addressed to the caller's roles,
 * newest first. Reads are per-item through the API; the underlying documents
 * are created by the reminder cron with dedupe keys.
 */
export default async function NotificationsPage() {
  const context = await requirePagePermission(PERMISSIONS.NOTIFICATION_READ);

  const roleNotifications = await listNotifications({
    recipientRoles: context.user.roles,
    limit: 200 * Math.max(context.user.roles.length, 1),
  });
  const merged = new Map<string, (typeof roleNotifications)[number]>();
  for (const n of roleNotifications) merged.set(n.id, n);

  const notifications: CentreNotification[] = [...merged.values()]
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((n) => ({
      id: n.id,
      type: n.type,
      title: n.title,
      body: n.body,
      linkUrl: n.linkUrl,
      createdAt: formatDate(n.createdAt),
      read: Boolean(n.readAt),
    }));

  return (
    <div className="flex flex-col gap-6" data-tour="notifications-centre">
      <PageHeader
        title="Notifications"
        description="Workflow and system alerts addressed to your roles."
        crumbs={[{ label: "Notifications" }]}
      />
      <Card flush icon={Bell} title="All notifications">
        <NotificationCentre notifications={notifications} />
      </Card>
    </div>
  );
}
