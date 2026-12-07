"use client"

// Medication tracker -- medicine and vaccines; poultry's /medication-tracker.
// Same component as the other livestock trackers (components/livestock/livestock-tracker).
import { LivestockTracker } from "@/components/livestock/livestock-tracker"

export default function LivestockMedicationTrackerPage() {
  return <LivestockTracker kind="Medication" />
}
