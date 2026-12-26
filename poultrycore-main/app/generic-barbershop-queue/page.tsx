"use client"
import { Suspense, useCallback, useEffect, useState } from "react"
import { type BarbershopWalkin, type BarbershopService, getWalkins, getServices } from "@/lib/api/generic-barbershop"

export default function Page() { return <Suspense fallback={null}><QueueDisplay /></Suspense> }

const statusColor: Record<string, string> = { Waiting: "bg-amber-500", InChair: "bg-blue-500", Completed: "bg-green-600" }

function QueueDisplay() {
  const [walkins, setWalkins] = useState<BarbershopWalkin[]>([])
  const [services, setServices] = useState<BarbershopService[]>([])
  const [time, setTime] = useState(new Date())

  const load = useCallback(async () => {
    try {
      const [w, s] = await Promise.all([getWalkins(), getServices()])
      setWalkins(w)
      setServices(s)
    } catch {}
  }, [])

  useEffect(() => { load(); const i = setInterval(load, 15000); return () => clearInterval(i) }, [load])
  useEffect(() => { const i = setInterval(() => setTime(new Date()), 1000); return () => clearInterval(i) }, [])

  // ESC to go back
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === "Escape") window.close() }
    window.addEventListener("keydown", h)
    return () => window.removeEventListener("keydown", h)
  }, [])

  const waiting = walkins.filter((w) => w.status === "Waiting")
  const inChair = walkins.filter((w) => w.status === "InChair")
  const active = [...waiting, ...inChair]
  const avgDuration = (() => {
    const a = services.filter((s) => s.isactive && s.duration > 0)
    return a.length > 0 ? Math.round(a.reduce((s, x) => s + x.duration, 0) / a.length) : 20
  })()

  return (
    <div className="min-h-screen bg-slate-900 text-white p-6 md:p-10">
      {/* Header */}
      <div className="flex items-center justify-between mb-8">
        <h1 className="text-3xl md:text-4xl font-bold tracking-tight">Queue</h1>
        <div className="text-2xl md:text-3xl font-mono text-slate-400">{time.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</div>
      </div>

      {/* Summary bar */}
      <div className="flex gap-6 mb-8 text-lg md:text-xl">
        <div className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-amber-500" /><span className="font-semibold">{waiting.length}</span> <span className="text-slate-400">Waiting</span></div>
        <div className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-blue-500" /><span className="font-semibold">{inChair.length}</span> <span className="text-slate-400">In Chair</span></div>
        {waiting.length > 0 && <div className="text-slate-400">Est. wait: <span className="text-amber-400 font-semibold">~{waiting.length * avgDuration} min</span></div>}
      </div>

      {/* Queue cards */}
      {active.length === 0 ? (
        <div className="text-center py-24">
          <p className="text-4xl text-slate-600 font-light">No customers in queue</p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {active.map((w, i) => {
            const posInWaiting = w.status === "Waiting" ? waiting.indexOf(w) + 1 : 0
            return (
              <div key={w.id} className="rounded-xl border border-slate-700 bg-slate-800 p-5 flex items-center gap-4">
                {/* Position number */}
                <div className={`w-14 h-14 rounded-full flex items-center justify-center text-2xl font-bold ${statusColor[w.status] ?? "bg-slate-600"}`}>
                  {w.status === "InChair" ? "✂" : `#${posInWaiting}`}
                </div>
                {/* Info */}
                <div className="flex-1 min-w-0">
                  <p className="text-xl font-semibold truncate">{(w.customerNameLinked ?? w.customername) || "Customer"}</p>
                  <p className="text-slate-400">{w.servicename ?? "Service"}</p>
                  <div className="flex items-center gap-3 mt-1">
                    <span className={`text-sm px-2 py-0.5 rounded-full ${w.status === "Waiting" ? "bg-amber-500/20 text-amber-400" : "bg-blue-500/20 text-blue-400"}`}>
                      {w.status === "InChair" ? "In Chair" : w.status}
                    </span>
                    {w.chairnumber && <span className="text-sm text-slate-500">Chair {w.chairnumber}</span>}
                    {posInWaiting > 0 && <span className="text-sm text-amber-400">~{posInWaiting * avgDuration} min</span>}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Footer */}
      <div className="fixed bottom-4 left-0 right-0 text-center text-sm text-slate-600">
        Auto-refreshes every 15 seconds · Press ESC to close
      </div>
    </div>
  )
}
