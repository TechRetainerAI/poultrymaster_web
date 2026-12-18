"use client"

// The ONE quick-view pop-up (centred dialog). Mounted once (app/layout.tsx); opened from any
// page with openImpact(type, id). Same API call and same <ImpactView> as the
// full Explorer page.

import { useEffect } from "react"
import { useQuery } from "@tanstack/react-query"
import { useAuthStore } from "@/lib/store/auth-store"
import Link from "next/link"
import { ArrowLeft, Maximize2 } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { getTransactionImpact } from "@/lib/api/transaction-impact"
import { impactPageHref, useImpactStore } from "@/lib/transaction-impact/store"
import { ImpactView } from "./impact-view"

export function useImpactQuery(type: string | null | undefined, id: string | null | undefined, asOf: string | null) {
  // Record ids are only unique WITHIN a company: the company is part of the key,
  // or switching company would show the previous company's record.
  const farmId = useAuthStore((s) => s.activeFarmId)
  return useQuery({
    queryKey: ["transaction-impact", farmId, type, id, asOf],
    queryFn: () => getTransactionImpact(type!, id!, { asOf }),
    enabled: !!type && !!id,
    staleTime: 30_000,
    retry: false,
  })
}

export function TransactionImpactDrawer() {
  const { stack, open, asOf, close, back, push, setAsOf } = useImpactStore()
  const cur = stack[stack.length - 1]
  const q = useImpactQuery(open ? cur?.type : null, open ? cur?.id : null, asOf)
  // A record belongs to one company: close the pop-up when the company changes.
  const farmId = useAuthStore((s) => s.activeFarmId)
  useEffect(() => { close() }, [farmId, close])

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) close() }}>
      <DialogContent className="flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="border-b px-4 py-3 pr-10 text-left">
          <div className="flex items-center gap-2">
            {stack.length > 1 && (
              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={back} aria-label="Back">
                <ArrowLeft className="h-4 w-4" />
              </Button>
            )}
            <DialogTitle className="text-base">Transaction impact</DialogTitle>
          </div>
          <DialogDescription className="text-xs">
            What this record changed, what happened after it, and where it stands now. Read-only.
          </DialogDescription>
          <div className="flex items-center gap-2 pt-1">
            <label className="text-xs text-muted-foreground" htmlFor="impact-asof">As of</label>
            <Input id="impact-asof" type="date" className="h-8 w-40 text-xs" value={asOf ?? ""}
              onChange={(e) => setAsOf(e.target.value || null)} />
            {asOf && <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={() => setAsOf(null)}>Today</Button>}
          </div>
        </DialogHeader>
        <div className="flex-1 overflow-y-auto px-4 py-3">
          {q.isLoading && (
            <div className="space-y-3">
              <Skeleton className="h-12 w-2/3" />
              <div className="grid grid-cols-3 gap-2"><Skeleton className="h-14" /><Skeleton className="h-14" /><Skeleton className="h-14" /></div>
              <Skeleton className="h-40" /><Skeleton className="h-24" />
            </div>
          )}
          {q.isError && (
            <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-900 dark:bg-rose-950/30 dark:text-rose-200">
              {(q.error as Error)?.message || "Could not load the impact of this record."}
            </div>
          )}
          {q.data && <ImpactView result={q.data} compact onOpenImpact={(t, id) => push(t, id)} />}
        </div>
        {cur && (
          <div className="border-t px-4 py-2">
            <Button asChild variant="outline" size="sm" className="w-full" onClick={close}>
              <Link href={impactPageHref(cur.type, cur.id)}><Maximize2 className="mr-2 h-4 w-4" />Open full analysis</Link>
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
