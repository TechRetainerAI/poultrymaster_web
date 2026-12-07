"use client"

// Feed tracker -- feed bought, made, collected and fed; poultry's /feed-tracker.
// Same component as the other livestock trackers (components/livestock/livestock-tracker).
import { LivestockTracker } from "@/components/livestock/livestock-tracker"

export default function LivestockFeedTrackerPage() {
  return <LivestockTracker kind="Feed" />
}
