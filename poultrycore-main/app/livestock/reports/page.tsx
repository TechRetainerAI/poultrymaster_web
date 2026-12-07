"use client"

// Reports -- every livestock report in one place, poultry's Reports catalogue
// for livestock, read from lib/reports/livestock-reports-config.ts (the same
// list the Reports menu shows). Breeding reports only show when the farm
// breeds animals.

import Link from "next/link"
import { BarChart3 } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { useLivestockFeatures } from "@/hooks/use-livestock-species"
import { LivestockPage } from "@/components/livestock/livestock-page"
import { LIVESTOCK_REPORT_GROUPS } from "@/lib/reports/livestock-reports-config"

export default function LivestockReportsPage() {
  const features = useLivestockFeatures()
  return (
    <LivestockPage title="Reports" description="Every report for the farm." icon={BarChart3}>
      {LIVESTOCK_REPORT_GROUPS.map((s) => (
        <section key={s.key} className="space-y-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">{s.label}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {s.entries.filter((e) => !e.needs || features[e.needs]).map((e) => (
              <Link key={e.href} href={e.href}>
                <Card className="h-full hover:border-amber-400 transition-colors">
                  <CardContent className="p-4 flex gap-3">
                    <e.icon className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
                    <div><div className="font-medium text-stone-900">{e.title}</div><div className="text-sm text-stone-500">{e.description}</div></div>
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </LivestockPage>
  )
}
