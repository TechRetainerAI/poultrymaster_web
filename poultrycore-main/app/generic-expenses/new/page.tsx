"use client"

// Add an expense on its own page: the same form as the Add Expense popup on
// Expenses (components/generic/expenses/generic-expense-form), with the room
// to attach several receipts. Also opens a Draft for editing (?edit=ID) and a
// reversed expense for Edit & repost (?corrects=ID). ?projectId=N preselects
// the project (Add expense from a project), ?repeat=describe|withAmount fills
// it in from the last expense.

export const dynamic = "force-dynamic"

import { Suspense, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { ArrowLeft, DollarSign, Loader2, Pencil, RotateCcw } from "lucide-react"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { DashboardHeader } from "@/components/dashboard/header"
import { Card, CardContent } from "@/components/ui/card"
import { GenericExpenseForm } from "@/components/generic/expenses/generic-expense-form"
import { getExpenses, type GenericExpense } from "@/lib/api/generic"
import { projectIdFromQuery } from "@/lib/generic/project-math"
import { useAuthStore } from "@/lib/store/auth-store"
import { useLogout } from "@/hooks/use-logout"

function NewGenericExpensePageInner() {
  const router = useRouter()
  const sp = useSearchParams()
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const logout = useLogout()

  const editId = Number(sp.get("edit")) || null
  const correctsId = Number(sp.get("corrects")) || null
  const repeatParam = sp.get("repeat")
  const repeat = repeatParam === "withAmount" ? "withAmount" : repeatParam === "describe" ? "describe" : null
  const fromProject = projectIdFromQuery(sp)
  const mode: "create" | "edit" | "repost" = editId ? "edit" : correctsId ? "repost" : "create"

  const [expenses, setExpenses] = useState<GenericExpense[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (activeFarmType && activeFarmType !== "Generic") { router.replace("/dashboard"); return }
    getExpenses(null).then(setExpenses).catch((e) => setError(e?.message ?? String(e)))
  }, [activeFarmType, router])

  const sourceId = editId ?? correctsId
  const source = sourceId && expenses ? expenses.find((e) => e.genericExpenseId === sourceId) ?? null : null
  const notEditable = mode === "edit" && source && !(source.status === "Draft" || source.status === "Submitted" || source.status === "Rejected")

  const title = mode === "edit" ? `Edit expense #${editId}`
    : mode === "repost" ? `Edit & repost expense #${correctsId}` : "New expense"
  const Icon = mode === "edit" ? Pencil : mode === "repost" ? RotateCcw : DollarSign

  return (
    <div className="flex h-screen bg-slate-50">
      <DashboardSidebar onLogout={logout} />
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <DashboardHeader />
        <main className="flex-1 overflow-auto p-4 md:p-6 pb-16 lg:pb-6">
          <button type="button" onClick={() => router.back()}
            className="inline-flex items-center text-sm text-slate-500 hover:text-slate-700 mb-2">
            <ArrowLeft className="h-3 w-3 mr-1" /> Back
          </button>
          <div className="mb-4">
            <h1 className="text-2xl font-semibold text-slate-900 flex items-center gap-2">
              <Icon className={mode === "create" ? "h-6 w-6 text-green-600" : "h-6 w-6 text-blue-600"} /> {title}
            </h1>
            <p className="text-sm text-slate-500">
              {mode === "edit" ? "Update the expense information." : "Saved as a Draft; approving it moves the money."}
            </p>
          </div>

          {error ? (
            <Card><CardContent className="py-8 text-center text-rose-600">{error}</CardContent></Card>
          ) : expenses === null ? (
            <div className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
          ) : sourceId && !source ? (
            <Card><CardContent className="py-8 text-center text-slate-500">
              Expense #{sourceId} was not found. <Link href="/generic-expenses" className="text-blue-700 underline">Back to expenses</Link>
            </CardContent></Card>
          ) : notEditable ? (
            <Card><CardContent className="py-8 text-center text-slate-500">
              Expense #{editId} is {source!.status}: an approved expense is final and is reversed, not edited.{" "}
              <Link href={`/generic-expenses/${editId}`} className="text-blue-700 underline">Open it</Link>
            </CardContent></Card>
          ) : (
            <div className="max-w-6xl">
              <GenericExpenseForm layout="page" mode={mode} source={source} repeat={mode === "create" ? repeat : null}
                initialProjectId={mode === "create" ? fromProject : null} expenses={expenses}
                onCancel={() => router.back()}
                onSaved={(id) => {
                  if (fromProject && mode === "create") router.push(`/generic-projects/${fromProject}?tab=costs`)
                  else router.push(id ? `/generic-expenses/${id}` : "/generic-expenses")
                }} />
            </div>
          )}
        </main>
      </div>
    </div>
  )
}

export default function NewGenericExpensePage() {
  return (
    <Suspense fallback={<div className="p-6 text-slate-500">Loading…</div>}>
      <NewGenericExpensePageInner />
    </Suspense>
  )
}
