"use client"

// Shown under the top bar while a half-filled form is waiting (lib/generic/form-return.ts).

import { useRouter } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { Button } from "@/components/ui/button"
import { forgetForm, returnToForm, useWaitingForm } from "@/lib/generic/form-return"

export function BackToForm() {
  const router = useRouter()
  const form = useWaitingForm()
  if (!form) return null
  return (
    <div id="back-to-form" className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-violet-200 bg-violet-50 px-4 py-2 text-sm text-violet-900">
      <span className="min-w-0 flex-1">Your {form.label} is not finished. What you typed is kept.</span>
      <Button size="sm" className="bg-violet-600 text-white hover:bg-violet-700" onClick={() => returnToForm((h) => router.push(h))}><ArrowLeft className="h-4 w-4" /> Back to your {form.label}</Button>
      <Button size="sm" variant="ghost" onClick={forgetForm}>Discard it</Button>
    </div>
  )
}
