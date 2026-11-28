/*
 * Server-side read cache for page data.
 *
 * Firestore reads are wrapped in `unstable_cache` with collection tags so a
 * mutation can expire the affected pages instead of waiting for a TTL. Cache
 * keys include every argument, so filtered and user-scoped reads (for example
 * `listNotifications({ recipientRoles })` or `getOnboarding(userId)`) never
 * collide with a different caller's view.
 *
 * Auth/session reads are deliberately NOT cached: revocation, disabling and
 * role changes must be visible on the next request.
 */

import { unstable_cache } from "next/cache";

import { CACHE_TAGS } from "@/lib/cache/tags";
import {
  getActiveAssignmentForDriver as getActiveAssignmentForDriverRepo,
  getActiveAssignmentForVehicle as getActiveAssignmentForVehicleRepo,
  listAssignments as listAssignmentsRepo,
} from "@/lib/repos/assignments";
import {
  listAllDocuments as listAllDocumentsRepo,
  listDocuments as listDocumentsRepo,
} from "@/lib/repos/documents";
import {
  countExpenses as countExpensesRepo,
  listExpenses as listExpensesRepo,
  totalExpensesMinor as totalExpensesMinorRepo,
} from "@/lib/repos/expenses";
import {
  countFuelEntries as countFuelEntriesRepo,
  listFuelEntries as listFuelEntriesRepo,
} from "@/lib/repos/fuel";
import {
  countIncidents as countIncidentsRepo,
  getIncidentById as getIncidentByIdRepo,
  listIncidents as listIncidentsRepo,
} from "@/lib/repos/incidents";
import { listInspections as listInspectionsRepo } from "@/lib/repos/inspections";
import {
  getScheduleById as getScheduleByIdRepo,
  getServiceRecordById as getServiceRecordByIdRepo,
  listAllSchedules as listAllSchedulesRepo,
  listRecentServiceRecords as listRecentServiceRecordsRepo,
  listSchedules as listSchedulesRepo,
  listServiceRecords as listServiceRecordsRepo,
} from "@/lib/repos/maintenance";
import { listNotifications as listNotificationsRepo } from "@/lib/repos/notifications";
import {
  countReadings as countReadingsRepo,
  listReadings as listReadingsRepo,
} from "@/lib/repos/odometers";
import { getOnboarding as getOnboardingRepo } from "@/lib/repos/onboarding";
import {
  countIssueTotals as countIssueTotalsRepo,
  getIssueById as getIssueByIdRepo,
  listIssues as listIssuesRepo,
} from "@/lib/repos/reports";
import {
  getTripAggregateMetrics as getTripAggregateMetricsRepo,
  getTripById as getTripByIdRepo,
  listTripsForDriverDate as listTripsForDriverDateRepo,
  listTripsForVehicle as listTripsForVehicleRepo,
  listTripsPaginated as listTripsPaginatedRepo,
} from "@/lib/repos/trips";
import {
  countUsers as countUsersRepo,
  getUserById as getUserByIdRepo,
  listUsers as listUsersRepo,
} from "@/lib/repos/users";
import {
  countWorkOrderTotals as countWorkOrderTotalsRepo,
  countWorkOrders as countWorkOrdersRepo,
  getWorkOrderById as getWorkOrderByIdRepo,
  listWorkOrders as listWorkOrdersRepo,
} from "@/lib/repos/work-orders";
import {
  getVehicleById as getVehicleByIdRepo,
  listVehicles as listVehiclesRepo,
} from "@/lib/repos/vehicles";

type AsyncFn<TArgs extends unknown[], TResult> = (...args: TArgs) => Promise<TResult>;

const DASHBOARD_INPUTS = [CACHE_TAGS.dashboard] as const;

/*
 * Next's cache serialises values as JSON, which turns `Date` instances into
 * strings. Firestore timestamps lose their `toDate()` method the same way.
 * Encode dates into an explicit marker before the cache sees them and revive
 * them afterwards, so cached and uncached reads have the same shape.
 *
 * The version in the key prevents entries written by the old serialiser from
 * being read by this one.
 */
const DATE_MARKER = "__egt_cached_date_v1__";
const CACHE_FORMAT_VERSION = 2;

type CachedDate = Record<typeof DATE_MARKER, string | null>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isFirestoreTimestamp(value: object): value is { toDate: () => Date } {
  return typeof (value as { toDate?: unknown }).toDate === "function";
}

function isCachedDate(value: Record<string, unknown>): value is CachedDate {
  const marker = value[DATE_MARKER];
  return marker === null || typeof marker === "string";
}

function dateMarker(value: Date): string | null {
  return Number.isNaN(value.getTime()) ? null : value.toISOString();
}

function encodeDates(value: unknown, seen: WeakSet<object> = new WeakSet()): unknown {
  if (!isRecord(value)) return value;

  if (value instanceof Date) return { [DATE_MARKER]: dateMarker(value) };
  if (isFirestoreTimestamp(value)) return { [DATE_MARKER]: dateMarker(value.toDate()) };

  if (seen.has(value)) return null;
  seen.add(value);

  const toJSON = (value as { toJSON?: unknown }).toJSON;
  if (typeof toJSON === "function") {
    const plain = (toJSON as () => unknown).call(value);
    const encoded = encodeDates(plain, seen);
    seen.delete(value);
    return encoded;
  }

  if (Array.isArray(value)) {
    const encoded = value.map((item) => encodeDates(item, seen));
    seen.delete(value);
    return encoded;
  }

  const encoded: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    encoded[key] = encodeDates(item, seen);
  }
  seen.delete(value);
  return encoded;
}

function decodeDates(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(decodeDates);
  if (!isRecord(value)) return value;
  if (isCachedDate(value)) return new Date(value[DATE_MARKER] ?? NaN);

  const decoded: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    decoded[key] = decodeDates(item);
  }
  return decoded;
}

function cachedRead<TArgs extends unknown[], TResult>(
  fn: AsyncFn<TArgs, TResult>,
  key: string,
  tags: readonly string[],
  revalidate: number,
): AsyncFn<TArgs, TResult> {
  const getCached = unstable_cache(
    async (...args: TArgs): Promise<unknown> => encodeDates(await fn(...args)),
    [`read:${key}:v${CACHE_FORMAT_VERSION}`],
    { tags: [...tags], revalidate },
  );

  return (async (...args: TArgs): Promise<TResult> =>
    decodeDates(await getCached(...args)) as TResult) as AsyncFn<TArgs, TResult>;
}

/** Reference data: changes rarely, but still expires on write. */
const REFERENCE_TTL = 60;
/** Live operational lists: short window plus tag invalidation on writes. */
const OPERATIONAL_TTL = 15;

export const listVehicles = cachedRead(
  listVehiclesRepo,
  "vehicles:list",
  [CACHE_TAGS.vehicles, CACHE_TAGS.odometerReadings, ...DASHBOARD_INPUTS],
  REFERENCE_TTL,
);
export const getVehicleById = cachedRead(
  getVehicleByIdRepo,
  "vehicles:get",
  [CACHE_TAGS.vehicles, CACHE_TAGS.odometerReadings],
  REFERENCE_TTL,
);

export const listUsers = cachedRead(listUsersRepo, "users:list", [CACHE_TAGS.users], REFERENCE_TTL);
export const countUsers = cachedRead(
  countUsersRepo,
  "users:count",
  [CACHE_TAGS.users],
  REFERENCE_TTL,
);
export const getUserById = cachedRead(
  getUserByIdRepo,
  "users:get",
  [CACHE_TAGS.users],
  REFERENCE_TTL,
);

export const listAllSchedules = cachedRead(
  listAllSchedulesRepo,
  "schedules:listAll",
  [CACHE_TAGS.schedules, ...DASHBOARD_INPUTS],
  REFERENCE_TTL,
);
export const listSchedules = cachedRead(
  listSchedulesRepo,
  "schedules:list",
  [CACHE_TAGS.schedules],
  REFERENCE_TTL,
);
export const getScheduleById = cachedRead(
  getScheduleByIdRepo,
  "schedules:get",
  [CACHE_TAGS.schedules],
  REFERENCE_TTL,
);
export const listServiceRecords = cachedRead(
  listServiceRecordsRepo,
  "serviceRecords:list",
  [CACHE_TAGS.serviceRecords],
  OPERATIONAL_TTL,
);
export const getServiceRecordById = cachedRead(
  getServiceRecordByIdRepo,
  "serviceRecords:get",
  [CACHE_TAGS.serviceRecords],
  OPERATIONAL_TTL,
);
export const listRecentServiceRecords = cachedRead(
  listRecentServiceRecordsRepo,
  "serviceRecords:recent",
  [CACHE_TAGS.serviceRecords],
  OPERATIONAL_TTL,
);

export const listAllDocuments = cachedRead(
  listAllDocumentsRepo,
  "documents:listAll",
  [CACHE_TAGS.documents, ...DASHBOARD_INPUTS],
  REFERENCE_TTL,
);
export const listDocuments = cachedRead(
  listDocumentsRepo,
  "documents:list",
  [CACHE_TAGS.documents],
  REFERENCE_TTL,
);

export const listAssignments = cachedRead(
  listAssignmentsRepo,
  "assignments:list",
  [CACHE_TAGS.assignments, ...DASHBOARD_INPUTS],
  OPERATIONAL_TTL,
);
export const getActiveAssignmentForDriver = cachedRead(
  getActiveAssignmentForDriverRepo,
  "assignments:activeDriver",
  [CACHE_TAGS.assignments],
  OPERATIONAL_TTL,
);
export const getActiveAssignmentForVehicle = cachedRead(
  getActiveAssignmentForVehicleRepo,
  "assignments:activeVehicle",
  [CACHE_TAGS.assignments],
  OPERATIONAL_TTL,
);

export const listIssues = cachedRead(
  listIssuesRepo,
  "reports:list",
  [CACHE_TAGS.reports, ...DASHBOARD_INPUTS],
  OPERATIONAL_TTL,
);
export const getIssueById = cachedRead(
  getIssueByIdRepo,
  "reports:get",
  [CACHE_TAGS.reports],
  OPERATIONAL_TTL,
);
export const countIssueTotals = cachedRead(
  countIssueTotalsRepo,
  "reports:countTotals",
  [CACHE_TAGS.reports],
  OPERATIONAL_TTL,
);

export const listWorkOrders = cachedRead(
  listWorkOrdersRepo,
  "workOrders:list",
  [CACHE_TAGS.workOrders, ...DASHBOARD_INPUTS],
  OPERATIONAL_TTL,
);
export const getWorkOrderById = cachedRead(
  getWorkOrderByIdRepo,
  "workOrders:get",
  [CACHE_TAGS.workOrders],
  OPERATIONAL_TTL,
);
export const countWorkOrders = cachedRead(
  countWorkOrdersRepo,
  "workOrders:count",
  [CACHE_TAGS.workOrders],
  OPERATIONAL_TTL,
);
export const countWorkOrderTotals = cachedRead(
  countWorkOrderTotalsRepo,
  "workOrders:countTotals",
  [CACHE_TAGS.workOrders],
  OPERATIONAL_TTL,
);

export const listExpenses = cachedRead(
  listExpensesRepo,
  "expenses:list",
  [CACHE_TAGS.expenses, ...DASHBOARD_INPUTS],
  OPERATIONAL_TTL,
);
export const countExpenses = cachedRead(
  countExpensesRepo,
  "expenses:count",
  [CACHE_TAGS.expenses],
  OPERATIONAL_TTL,
);
export const totalExpensesMinor = cachedRead(
  totalExpensesMinorRepo,
  "expenses:totalMinor",
  [CACHE_TAGS.expenses],
  OPERATIONAL_TTL,
);

export const listFuelEntries = cachedRead(
  listFuelEntriesRepo,
  "fuel:list",
  [CACHE_TAGS.fuel],
  OPERATIONAL_TTL,
);
export const countFuelEntries = cachedRead(
  countFuelEntriesRepo,
  "fuel:count",
  [CACHE_TAGS.fuel],
  OPERATIONAL_TTL,
);

export const listReadings = cachedRead(
  listReadingsRepo,
  "odometers:list",
  [CACHE_TAGS.odometerReadings],
  OPERATIONAL_TTL,
);
export const countReadings = cachedRead(
  countReadingsRepo,
  "odometers:count",
  [CACHE_TAGS.odometerReadings],
  OPERATIONAL_TTL,
);

export const listIncidents = cachedRead(
  listIncidentsRepo,
  "incidents:list",
  [CACHE_TAGS.incidents],
  OPERATIONAL_TTL,
);
export const getIncidentById = cachedRead(
  getIncidentByIdRepo,
  "incidents:get",
  [CACHE_TAGS.incidents],
  OPERATIONAL_TTL,
);
export const countIncidents = cachedRead(
  countIncidentsRepo,
  "incidents:count",
  [CACHE_TAGS.incidents],
  OPERATIONAL_TTL,
);

export const listInspections = cachedRead(
  listInspectionsRepo,
  "inspections:list",
  [CACHE_TAGS.inspections],
  OPERATIONAL_TTL,
);

export const listTripsPaginated = cachedRead(
  listTripsPaginatedRepo,
  "trips:listPaginated",
  [CACHE_TAGS.trips],
  OPERATIONAL_TTL,
);
export const getTripAggregateMetrics = cachedRead(
  getTripAggregateMetricsRepo,
  "trips:aggregate",
  [CACHE_TAGS.trips],
  OPERATIONAL_TTL,
);
export const getTripById = cachedRead(
  getTripByIdRepo,
  "trips:get",
  [CACHE_TAGS.trips],
  OPERATIONAL_TTL,
);
export const listTripsForVehicle = cachedRead(
  listTripsForVehicleRepo,
  "trips:forVehicle",
  [CACHE_TAGS.trips],
  OPERATIONAL_TTL,
);
export const listTripsForDriverDate = cachedRead(
  listTripsForDriverDateRepo,
  "trips:forDriverDate",
  [CACHE_TAGS.trips],
  OPERATIONAL_TTL,
);

export const listNotifications = cachedRead(
  listNotificationsRepo,
  "notifications:list",
  [CACHE_TAGS.notifications],
  OPERATIONAL_TTL,
);

export const getOnboarding = cachedRead(
  getOnboardingRepo,
  "onboarding:get",
  [CACHE_TAGS.onboarding],
  REFERENCE_TTL,
);
