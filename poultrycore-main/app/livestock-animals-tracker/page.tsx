"use client"

// Animals tracker -- head in and out of every group; poultry's /birds-left-tracker.
// Same component as the other livestock trackers (components/livestock/livestock-tracker).
import { LivestockTracker } from "@/components/livestock/livestock-tracker"

export default function LivestockAnimalsTrackerPage() {
  return <LivestockTracker kind="Animals" />
}
