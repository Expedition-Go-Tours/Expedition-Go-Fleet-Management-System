import type { DocumentData, QueryDocumentSnapshot } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/db/collections";
import { getAdminDb } from "@/lib/firebase/admin";
import { toDate } from "@/lib/repos/timestamps";

/*
 * In-app notifications.
 *
 * Idempotency is enforced by `dedupeKey`: the same reminder occurrence
 * (vehicle + schedule + threshold + period) is written exactly once, so a
 * cron retry or overlapping run never duplicates a notification.
 */

export const NOTIFICATION_TYPES = [
  "MAINTENANCE_DUE_SOON_KM",
  "MILEAGE_RECONCILIATION",
  "MILEAGE_STALE",
  "MAINTENANCE_DUE_SOON_DATE",
  "MAINTENANCE_DUE",
  "MAINTENANCE_OVERDUE",
  "SAFETY_HOLD_APPLIED",
  "CRITICAL_ISSUE",
  "DOCUMENT_EXPIRING",
  "DOCUMENT_EXPIRED",
  "WORK_ORDER_OVERDUE",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export interface Notification {
  id: string;
  recipientRole: string;
  type: NotificationType;
  title: string;
  body: string;
  /** Deep link to the relevant vehicle/report/task/work order. */
  linkUrl: string;
  entityType: string;
  entityId: string;
  dedupeKey: string;
  readAt?: Date;
  createdAt: Date;
}

function notificationsRef() {
  return getAdminDb().collection(COLLECTIONS.notifications);
}

function toNotification(id: string, data: DocumentData): Notification {
  return {
    id,
    recipientRole: String(data.recipientRole ?? "OPERATIONS"),
    type: (data.type ?? "MAINTENANCE_DUE") as NotificationType,
    title: String(data.title ?? ""),
    body: String(data.body ?? ""),
    linkUrl: String(data.linkUrl ?? "/"),
    entityType: String(data.entityType ?? ""),
    entityId: String(data.entityId ?? ""),
    dedupeKey: String(data.dedupeKey ?? ""),
    readAt: toDate(data.readAt),
    createdAt: toDate(data.createdAt) ?? new Date(0),
  };
}

/**
 * Create a notification if its dedupeKey has not been used. Returns
 * `created: false` when the notification already exists (idempotent).
 * A transaction reads the dedupe doc before writing, so concurrent cron
 * runs cannot double-insert.
 */
export async function createNotification(input: {
  recipientRole: string;
  type: NotificationType;
  title: string;
  body: string;
  linkUrl: string;
  entityType: string;
  entityId: string;
  dedupeKey: string;
}): Promise<{ notification: Notification; created: boolean }> {
  const db = getAdminDb();
  // The dedupe document id IS the key — deterministic and indexed.
  const dedupeId = input.dedupeKey.replace(/[^\w:.-]/g, "_").slice(0, 500);
  const docRef = notificationsRef().doc(dedupeId);

  return db.runTransaction(async (tx) => {
    const existing = await tx.get(docRef);
    if (existing.exists) {
      return { notification: toNotification(existing.id, existing.data() ?? {}), created: false };
    }
    const notification: Notification = {
      id: dedupeId,
      recipientRole: input.recipientRole,
      type: input.type,
      title: input.title.slice(0, 200),
      body: input.body.slice(0, 1000),
      linkUrl: input.linkUrl,
      entityType: input.entityType,
      entityId: input.entityId,
      dedupeKey: input.dedupeKey,
      createdAt: new Date(),
    };
    tx.set(docRef, { ...notification });
    return { notification, created: true };
  });
}

/** Firestore `in` supports at most 10 values per query. */
const ROLE_QUERY_CHUNK_SIZE = 10;

/**
 * Latest notifications, filtered by one role or by any of several roles.
 * Multiple roles use one `in` query instead of one round trip per role.
 */
export async function listNotifications(options?: {
  recipientRole?: string;
  recipientRoles?: string[];
  unreadOnly?: boolean;
  limit?: number;
}): Promise<Notification[]> {
  let docs: QueryDocumentSnapshot[];

  if (options?.recipientRoles) {
    // An empty role set must never fall through to an unfiltered scan.
    if (options.recipientRoles.length === 0) return [];
    const roles = [...new Set(options.recipientRoles)];
    const chunks: string[][] = [];
    for (let i = 0; i < roles.length; i += ROLE_QUERY_CHUNK_SIZE) {
      chunks.push(roles.slice(i, i + ROLE_QUERY_CHUNK_SIZE));
    }
    const snapshots = await Promise.all(
      chunks.map((chunk) =>
        notificationsRef().where("recipientRole", "in", chunk).limit(2000).get(),
      ),
    );
    const seen = new Set<string>();
    docs = [];
    for (const snapshot of snapshots) {
      for (const doc of snapshot.docs) {
        if (seen.has(doc.id)) continue;
        seen.add(doc.id);
        docs.push(doc);
      }
    }
  } else {
    let query: import("firebase-admin/firestore").Query = notificationsRef();
    if (options?.recipientRole) {
      query = query.where("recipientRole", "==", options.recipientRole);
    }
    docs = (await query.limit(2000).get()).docs;
  }

  return docs
    .map((d) => toNotification(d.id, d.data()))
    .filter((n) => (options?.unreadOnly ? !n.readAt : true))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, options?.limit ?? 50);
}

export async function markNotificationRead(id: string): Promise<void> {
  const { FieldValue } = await import("firebase-admin/firestore");
  await notificationsRef().doc(id).update({ readAt: FieldValue.serverTimestamp() });
}
