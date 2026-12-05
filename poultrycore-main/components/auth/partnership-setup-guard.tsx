"use client"

// PartnershipSetupGuard: a Generic company with Partnership & Capital switched
// on must have at least one active partner and an approved company agreement
// before it can use the other Generic pages. Profit is shared automatically
// from the P&L (555), so without partners and an agreement nothing can be
// shared. Mounted once in app/layout.tsx. The Partners pages and the settings
// pages (where the module can be switched off) stay open.

import { useEffect, useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { Handshake } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useAuthStore } from "@/lib/store/auth-store"
import { listAgreements, listPartners } from "@/lib/api/generic-partners"
import { usePartnershipsEnabled } from "@/components/generic/partners/shared"

const OPEN_PATHS = ["/generic-partners", "/generic-business-features", "/generic-settings"]

type Missing = { partners: boolean; agreement: boolean }

// Survives page changes so the check runs once per company until it passes.
const done = new Set<string>()

export function PartnershipSetupGuard() {
  const pathname = usePathname() ?? ""
  const farmId = useAuthStore((s) => s.activeFarmId)
  const farmType = useAuthStore((s) => s.activeFarmType)
  const { enabled, loading } = usePartnershipsEnabled()
  const [missing, setMissing] = useState<Missing | null>(null)

  const onGenericPage = pathname.startsWith("/generic") && !OPEN_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"))

  useEffect(() => {
    setMissing(null)
    if (farmType !== "Generic" || !farmId || loading || !enabled || !onGenericPage) return
    if (done.has(farmId)) return
    let alive = true
    Promise.all([listPartners(), listAgreements({ scope: "Company" })])
      .then(([l, a]) => {
        if (!alive) return
        const m: Missing = {
          partners: !l.partners.some((p) => p.status === "Active"),
          agreement: !a.some((x) => x.status === "Approved"),
        }
        if (!m.partners && !m.agreement) done.add(farmId)
        else setMissing(m)
      })
      .catch(() => { /* a failed check never locks anyone out */ })
    return () => { alive = false }
  }, [farmId, farmType, enabled, loading, onGenericPage, pathname])

  if (!missing || !onGenericPage) return null
  return (
    <Dialog open>
      <DialogContent className="max-w-md [&>button]:hidden" onInteractOutside={(e) => e.preventDefault()} onEscapeKeyDown={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Handshake className="h-5 w-5 text-sky-600" /> Finish your partnership setup</DialogTitle>
          <DialogDescription>
            This company is set up as a partnership. Profit is shared to partners automatically from the P&amp;L,
            so the partners and how profit is shared must be filled in first.
          </DialogDescription>
        </DialogHeader>
        <ul className="text-sm space-y-1">
          <li className={missing.partners ? "text-red-700" : "text-emerald-700"}>{missing.partners ? "✗" : "✓"} At least one active partner</li>
          <li className={missing.agreement ? "text-red-700" : "text-emerald-700"}>{missing.agreement ? "✗" : "✓"} An approved company profit-sharing agreement</li>
        </ul>
        <div className="flex flex-col gap-2 pt-2">
          <Button asChild><Link href="/generic-partners/setup">Fill in partners and agreement</Link></Button>
          <p className="text-xs text-slate-500">Not a partnership? Switch Partnership &amp; Capital off on <Link className="underline" href="/generic-business-features">Business features</Link>.</p>
        </div>
      </DialogContent>
    </Dialog>
  )
}
