// Addresses of software company pages that were taken out on 30 Dec 2026 (kept in the folder "later update"), and
// anything mistyped: an old bookmark opens the page that does that work now.

import { notFound, redirect } from "next/navigation"

const NOW: Record<string, string> = {
  licences: "/generic-software/agreements", changes: "/generic-software/quotes", outages: "/generic-software", articles: "/generic-software", tickets: "/generic-software",
  "win-back": "/generic-customers", clients: "/generic-customers", onboarding: "/generic-software/board", time: "/generic-software/board", releases: "/generic-software/products", resellers: "/generic-software/leads",
}

export default async function OldPage({ params }: { params: Promise<{ old: string[] }> }) {
  const [first] = (await params).old
  if (!Object.hasOwn(NOW, first)) notFound()
  redirect(NOW[first])
}
