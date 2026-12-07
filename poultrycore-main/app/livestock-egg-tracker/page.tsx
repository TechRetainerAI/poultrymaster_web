"use client"

// Egg tracker -- eggs from daily records and egg sales; poultry's /egg-tracker.
// Same component as the other livestock trackers (components/livestock/livestock-tracker).
import { LivestockTracker } from "@/components/livestock/livestock-tracker"

export default function LivestockEggTrackerPage() {
  return <LivestockTracker kind="Eggs" />
}
