"use client"

// Milk tracker -- milk from daily records and milk sales.
// Same component as the other livestock trackers (components/livestock/livestock-tracker).
import { LivestockTracker } from "@/components/livestock/livestock-tracker"

export default function LivestockMilkTrackerPage() {
  return <LivestockTracker kind="Milk" />
}
