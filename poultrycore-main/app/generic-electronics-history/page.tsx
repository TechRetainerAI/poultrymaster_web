"use client"

import { Suspense, useCallback, useEffect, useState } from "react"
import {
  Search, Users, Smartphone, Wrench, Shield, ArrowLeftRight,
  CreditCard, ChevronDown, ChevronUp,
} from "lucide-react"
import { ElectronicsShell } from "@/components/generic/electronics/electronics-shell"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { useFmt } from "@/lib/currency"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import {
  type CustomerHistory,
  getCustomerHistory,
} from "@/lib/api/generic-electronics"
import { getCustomers } from "@/lib/api/generic"
import type { GenericCustomer } from "@/lib/api/generic"

export default function HistoryPage() {
  return <Suspense fallback={null}><CustomerDeviceHistory /></Suspense>
}

function CustomerDeviceHistory() {
  const { toast } = useToast()
  const fmt = useFmt()
  const [customers, setCustomers] = useState<GenericCustomer[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [search, setSearch] = useState("")
  const [history, setHistory] = useState<CustomerHistory | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadingCustomers, setLoadingCustomers] = useState(true)
  const [expandedSection, setExpandedSection] = useState<string | null>("devices")

  useEffect(() => {
    getCustomers()
      .then(setCustomers)
      .catch((e: any) => toast({ title: "Could not load customers", description: e?.message, variant: "destructive" }))
      .finally(() => setLoadingCustomers(false))
  }, [toast])

  const loadHistory = useCallback(async (id: number) => {
    setLoading(true)
    setSelectedId(id)
    try {
      setHistory(await getCustomerHistory(id))
    } catch (e: any) {
      toast({ title: "Could not load history", description: e?.message, variant: "destructive" })
    } finally { setLoading(false) }
  }, [toast])

  const filteredCustomers = customers.filter((c) => {
    const q = search.toLowerCase()
    return !q || (c.customerName ?? "").toLowerCase().includes(q)
      || (c.phoneNumber ?? "").toLowerCase().includes(q)
      || (c.email ?? "").toLowerCase().includes(q)
  })

  const toggleSection = (s: string) => setExpandedSection(expandedSection === s ? null : s)

  const sections = history ? [
    { key: "devices", label: "Devices Purchased", icon: Smartphone, count: history.devices.length, color: "text-sky-600" },
    { key: "repairs", label: "Repair History", icon: Wrench, count: history.repairs.length, color: "text-orange-600" },
    { key: "warranties", label: "Warranties", icon: Shield, count: history.warranties.length, color: "text-green-600" },
    { key: "tradeins", label: "Trade-ins", icon: ArrowLeftRight, count: history.tradeins.length, color: "text-purple-600" },
    { key: "installments", label: "Installment Plans", icon: CreditCard, count: history.installments.length, color: "text-amber-600" },
  ] : []

  return (
    <ElectronicsShell title="Customer Device History" wide
      subtitle="View all devices, repairs, warranties, trade-ins and installments for a customer">

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Customer list */}
        <div className="lg:col-span-1 space-y-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
            <Input placeholder="Search customers..." className="pl-9"
              value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>

          <div className="rounded-lg border bg-white max-h-[60vh] overflow-y-auto">
            {loadingCustomers ? (
              <div className="p-4 text-center text-sm text-slate-500">Loading customers...</div>
            ) : filteredCustomers.length === 0 ? (
              <div className="p-4 text-center text-sm text-slate-500">No customers found.</div>
            ) : (
              filteredCustomers.map((c) => (
                <button key={c.genericCustomerId} onClick={() => loadHistory(c.genericCustomerId)}
                  className={`w-full text-left px-3 py-2 border-b last:border-0 hover:bg-slate-50 transition ${selectedId === c.genericCustomerId ? "bg-indigo-50 border-l-2 border-l-indigo-500" : ""}`}>
                  <p className="font-medium text-sm text-slate-900">{c.customerName}</p>
                  <p className="text-xs text-slate-500">{c.phoneNumber ?? ""} {c.email ? `| ${c.email}` : ""}</p>
                </button>
              ))
            )}
          </div>
        </div>

        {/* History panel */}
        <div className="lg:col-span-2 space-y-2">
          {!selectedId ? (
            <div className="rounded-lg border bg-white p-8 text-center">
              <Users className="mx-auto h-10 w-10 text-slate-300" />
              <p className="mt-2 text-sm text-slate-500">Select a customer to view their device history.</p>
            </div>
          ) : loading ? (
            <div className="space-y-3">
              {[1,2,3].map((i) => <div key={i} className="h-16 animate-pulse rounded-lg bg-slate-200" />)}
            </div>
          ) : !history ? (
            <div className="rounded-lg border bg-white p-8 text-center text-sm text-slate-500">No history found.</div>
          ) : (
            <div className="space-y-2">
              {/* Summary */}
              <div className="grid grid-cols-5 gap-2">
                {sections.map((s) => {
                  const Icon = s.icon
                  return (
                    <div key={s.key} className="rounded-lg border bg-white p-2 text-center">
                      <Icon className={`mx-auto h-4 w-4 ${s.color}`} />
                      <p className="text-lg font-semibold">{s.count}</p>
                      <p className="text-[10px] text-slate-500">{s.label}</p>
                    </div>
                  )
                })}
              </div>

              {/* Expandable sections */}
              {sections.map((s) => {
                const Icon = s.icon
                const isOpen = expandedSection === s.key
                return (
                  <div key={s.key} className="rounded-lg border bg-white overflow-hidden">
                    <button onClick={() => toggleSection(s.key)}
                      className="w-full flex items-center gap-2 p-3 hover:bg-slate-50 transition">
                      <Icon className={`h-4 w-4 ${s.color}`} />
                      <span className="font-medium text-sm flex-1 text-left">{s.label}</span>
                      <Badge variant="outline">{s.count}</Badge>
                      {isOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    </button>
                    {isOpen && s.count > 0 && (
                      <div className="border-t p-3">
                        {s.key === "devices" && (
                          <div className="space-y-1">
                            {history.devices.map((d) => (
                              <div key={d.genericelectronicsdeviceid} className="flex items-center gap-2 text-sm bg-slate-50 rounded px-2 py-1.5">
                                <div className="flex-1 min-w-0">
                                  <span className="font-medium">{d.devicename}</span>
                                  <span className="text-xs text-slate-500 ml-2">{d.brand} {d.model}</span>
                                  {d.imei && <span className="text-xs text-slate-400 ml-2">IMEI: {d.imei}</span>}
                                </div>
                                <Badge variant="outline" className="text-xs">{d.status}</Badge>
                                <span className="text-sm font-medium">{fmt(d.sellingprice)}</span>
                              </div>
                            ))}
                          </div>
                        )}
                        {s.key === "repairs" && (
                          <div className="space-y-1">
                            {history.repairs.map((r) => (
                              <div key={r.genericelectronicsrepairid} className="flex items-center gap-2 text-sm bg-slate-50 rounded px-2 py-1.5">
                                <div className="flex-1 min-w-0">
                                  {r.ticketnumber && <span className="font-mono text-xs text-indigo-600 mr-1">{r.ticketnumber}</span>}
                                  <span className="font-medium">{r.devicename}</span>
                                  <span className="text-xs text-slate-500 ml-2">{r.faultdescription.slice(0, 50)}{r.faultdescription.length > 50 ? "..." : ""}</span>
                                </div>
                                <Badge variant="outline" className="text-xs">{r.status}</Badge>
                                <span className="text-sm">{fmt(r.totalcharge)}</span>
                              </div>
                            ))}
                          </div>
                        )}
                        {s.key === "warranties" && (
                          <div className="space-y-1">
                            {history.warranties.map((w) => (
                              <div key={w.genericelectronicswarrantyid} className="flex items-center gap-2 text-sm bg-slate-50 rounded px-2 py-1.5">
                                <div className="flex-1 min-w-0">
                                  <span className="font-medium">{w.devicename ?? "Device"}</span>
                                  <span className="text-xs text-slate-500 ml-2">{w.warrantytype} | {w.startdate} &rarr; {w.enddate}</span>
                                </div>
                                <Badge variant="outline" className="text-xs">{w.status}</Badge>
                                <span className="text-xs">Claims: {w.claimcount}/{w.maxclaims}</span>
                              </div>
                            ))}
                          </div>
                        )}
                        {s.key === "tradeins" && (
                          <div className="space-y-1">
                            {history.tradeins.map((t) => (
                              <div key={t.genericelectronicstradeinid} className="flex items-center gap-2 text-sm bg-slate-50 rounded px-2 py-1.5">
                                <div className="flex-1 min-w-0">
                                  <span className="font-medium">{t.devicename}</span>
                                  <span className="text-xs text-slate-500 ml-2">Grade {t.conditiongrade}</span>
                                </div>
                                <Badge variant="outline" className="text-xs">{t.status}</Badge>
                                <span className="text-sm">{fmt(t.offeredprice)}</span>
                              </div>
                            ))}
                          </div>
                        )}
                        {s.key === "installments" && (
                          <div className="space-y-1">
                            {history.installments.map((i) => (
                              <div key={i.genericelectronicsinstallmentid} className="flex items-center gap-2 text-sm bg-slate-50 rounded px-2 py-1.5">
                                <div className="flex-1 min-w-0">
                                  <span className="font-medium">{i.devicename}</span>
                                  <span className="text-xs text-slate-500 ml-2">{i.frequency} x {i.numberofinstallments}</span>
                                </div>
                                <Badge variant="outline" className="text-xs">{i.status}</Badge>
                                <span className="text-sm">{fmt(i.totalpaid)} / {fmt(i.totalprice)}</span>
                              </div>
                            ))}
                          </div>
                        )}
                        {s.count === 0 && <p className="text-xs text-slate-400 text-center py-2">None</p>}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </ElectronicsShell>
  )
}
