/*
 * Cache invalidation for route handlers.
 *
 * Writes expire the tags they affect. Most fleet data uses stale-while-revalidate
 * (`"max"`) so the next reader is fast while fresh data loads in the background.
 * Identity/session/notification changes use `{ expire: 0 }` so no stale copy is
 * served after a security or unread-count change.
 */

import { revalidateTag } from "next/cache";

import { CACHE_TAGS } from "@/lib/cache/tags";

export function invalidateTags(
  tags: readonly string[],
  options: { immediate?: boolean } = {},
): void {
  for (const tag of new Set(tags)) {
    revalidateTag(tag, options.immediate ? { expire: 0 } : "max");
  }
}

export function invalidateVehicleData(): void {
  invalidateTags([CACHE_TAGS.vehicles, CACHE_TAGS.odometerReadings, CACHE_TAGS.dashboard]);
}

export function invalidateFuelData(): void {
  invalidateTags([
    CACHE_TAGS.fuel,
    CACHE_TAGS.expenses,
    CACHE_TAGS.odometerReadings,
    CACHE_TAGS.vehicles,
    CACHE_TAGS.dashboard,
  ]);
}

export function invalidateExpenseData(): void {
  invalidateTags([CACHE_TAGS.expenses, CACHE_TAGS.dashboard]);
}

export function invalidateWorkOrderData(): void {
  invalidateTags([CACHE_TAGS.workOrders, CACHE_TAGS.dashboard]);
}

export function invalidateServiceData(): void {
  invalidateTags([
    CACHE_TAGS.serviceRecords,
    CACHE_TAGS.schedules,
    CACHE_TAGS.workOrders,
    CACHE_TAGS.expenses,
    CACHE_TAGS.odometerReadings,
    CACHE_TAGS.vehicles,
    CACHE_TAGS.dashboard,
  ]);
}

export function invalidateScheduleData(): void {
  invalidateTags([CACHE_TAGS.schedules, CACHE_TAGS.dashboard]);
}

export function invalidateDocumentData(): void {
  invalidateTags([CACHE_TAGS.documents, CACHE_TAGS.dashboard]);
}

export function invalidateAssignmentData(): void {
  invalidateTags([
    CACHE_TAGS.assignments,
    CACHE_TAGS.odometerReadings,
    CACHE_TAGS.vehicles,
    CACHE_TAGS.dashboard,
  ]);
}

export function invalidateTripData(): void {
  invalidateTags([CACHE_TAGS.trips, CACHE_TAGS.vehicles, CACHE_TAGS.dashboard]);
}

export function invalidateReportData(): void {
  invalidateTags([CACHE_TAGS.reports, CACHE_TAGS.workOrders, CACHE_TAGS.dashboard]);
}

export function invalidateIncidentData(): void {
  invalidateTags([CACHE_TAGS.incidents]);
}

export function invalidateInspectionData(): void {
  invalidateTags([CACHE_TAGS.inspections, CACHE_TAGS.reports, CACHE_TAGS.dashboard]);
}

export function invalidateNotificationData(): void {
  invalidateTags([CACHE_TAGS.notifications], { immediate: true });
}

/** Identity, roles, MFA and password changes must never serve a stale profile. */
export function invalidateUserData(): void {
  invalidateTags([CACHE_TAGS.users, CACHE_TAGS.sessions, CACHE_TAGS.dashboard], {
    immediate: true,
  });
}

export function invalidateOnboardingData(): void {
  invalidateTags([CACHE_TAGS.onboarding], { immediate: true });
}
