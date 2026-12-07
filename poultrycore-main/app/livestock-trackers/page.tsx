"use client"

// The old Monthly trackers page. The trackers are now poultry's: one ledger
// page each (components/livestock/livestock-tracker). Old links and pinned
// Quick Links land on the matching one.

import { Suspense, useEffect } from "react"
import { useRouter, useSearchParams } from "next/navigation"

const TO: Record<string, string> = {
  Deaths: "/livestock-dead-animals-tracker", Eggs: "/livestock-egg-tracker", Milk: "/livestock-milk-tracker",
  Feed: "/livestock-feed-tracker", Head: "/livestock-animals-tracker",
}

function Forward() {
  const router = useRouter()
  const params = useSearchParams()
  useEffect(() => { router.replace(TO[params.get("kind") ?? ""] ?? "/livestock-feed-tracker") }, [router, params])
  return null
}

export default function LivestockTrackersPage() {
  return <Suspense><Forward /></Suspense>
}
