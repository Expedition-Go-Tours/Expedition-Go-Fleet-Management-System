/**
 * Canonical cache tags. These mirror Firestore collection names so a write to
 * a collection can expire every page that read it. `dashboard` is a derived
 * tag: it is attached to the reads that feed the control centre, so one write
 * can clear all of those inputs at once.
 */
export const CACHE_TAGS = {
  assignments: "assignments",
  dashboard: "dashboard",
  documents: "vehicleDocuments",
  expenses: "expenses",
  fuel: "fuelEntries",
  incidents: "incidentReports",
  inspections: "inspections",
  notifications: "notifications",
  odometerReadings: "odometerReadings",
  onboarding: "onboarding",
  reports: "maintenanceReports",
  schedules: "maintenanceSchedules",
  serviceRecords: "serviceRecords",
  sessions: "sessions",
  templates: "maintenanceTemplates",
  trips: "trips",
  users: "users",
  vehicles: "vehicles",
  workOrders: "workOrders",
} as const;

export type CacheTag = (typeof CACHE_TAGS)[keyof typeof CACHE_TAGS];
