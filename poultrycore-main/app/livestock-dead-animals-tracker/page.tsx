"use client"

// Dead animals tracker -- every death and cull; poultry's /dead-birds-tracker.
// Same component as the other livestock trackers (components/livestock/livestock-tracker).
import { LivestockTracker } from "@/components/livestock/livestock-tracker"

export default function LivestockDeadAnimalsTrackerPage() {
  return <LivestockTracker kind="Deaths" />
}
