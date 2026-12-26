"use client"

// Company logo (743), shown on every company type's Setup page. Self-contained like
// ReportDefaultPeriodsField: it saves by itself, so no setup form has to know about it.

import { useEffect, useRef, useState } from "react"
import { ImagePlus, Loader2, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { useToast } from "@/hooks/use-toast"
import { usePermissions } from "@/hooks/use-permissions"
import { useCompanyLogo } from "@/components/company/company-logo"
import { deleteCompanyLogo, fetchCompanyLogo, saveCompanyLogo } from "@/lib/api/company-logo"
import { cacheCompanyLogo, prepareLogo } from "@/lib/company/logo"
import { getUserContext } from "@/lib/api/config"

export function CompanyLogoField({ className }: { className?: string }) {
  const { toast } = useToast()
  const { isAdmin } = usePermissions()
  const logo = useCompanyLogo()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(true)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    let cancelled = false
    const { farmId } = getUserContext()
    fetchCompanyLogo(farmId)
      .then((l) => { if (!cancelled) cacheCompanyLogo(farmId, l) })
      .catch((e) => { if (!cancelled) setError(e?.message ?? "Could not load the logo.") })
      .finally(() => { if (!cancelled) setBusy(false) })
    return () => { cancelled = true }
  }, [])

  const run = async (work: (farmId: string) => Promise<string | null>, done: string) => {
    const { farmId } = getUserContext()
    setBusy(true); setError("")
    try {
      cacheCompanyLogo(farmId, await work(farmId))
      toast({ title: done })
    } catch (e: any) {
      setError(e?.message ?? "Could not save the logo.")
    } finally {
      setBusy(false); setConfirming(false)
    }
  }

  const choose = (file?: File) => {
    if (input.current) input.current.value = "" // so the same file can be chosen again
    if (file) void run(async (farmId) => saveCompanyLogo(farmId, await prepareLogo(file)), "Logo saved")
  }

  return (
    <div className={className}>
      <Label>Company logo</Label>
      <p className="mt-1 text-xs text-slate-500">
        Printed on this company&apos;s receipts and invoices, next to its name. JPG, PNG or WebP.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-4">
        <div className="flex h-24 w-48 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white p-2">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element -- a data URL
            <img src={logo} alt="Company logo" className="max-h-full max-w-full object-contain" />
          ) : busy ? <Loader2 className="h-5 w-5 animate-spin text-slate-400" /> : <span className="text-xs text-slate-400">No logo yet</span>}
        </div>
        {isAdmin ? (
          <div className="flex flex-wrap gap-2">
            <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" className="hidden"
              aria-label="Choose a logo" onChange={(e) => choose(e.target.files?.[0])} />
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
              {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <ImagePlus className="mr-1 h-4 w-4" />}
              {logo ? "Replace" : "Upload logo"}
            </Button>
            {logo && (confirming ? (
              <>
                <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => run(deleteCompanyLogo, "Logo removed")}>Yes, remove it</Button>
                <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>Keep it</Button>
              </>
            ) : (
              <Button type="button" size="sm" variant="ghost" className="text-red-600" disabled={busy} onClick={() => setConfirming(true)}>
                <Trash2 className="mr-1 h-4 w-4" /> Remove
              </Button>
            ))}
          </div>
        ) : <p className="text-xs text-slate-500">Only the owner or an admin can change the logo.</p>}
      </div>
      {error && <p className="mt-1.5 text-xs text-red-600">{error}</p>}
    </div>
  )
}
