"use client"

// ---------------------------------------------------------------------------
// The one "Create new company" card, used by the Business Office home
// (app/business-office/page.tsx), its Companies panel
// (components/business-office/companies-panel.tsx) and /companies.
//
// Dark navy throughout so the card and its business-type list
// (business-type-selector.tsx, the sign-up page's look) read as one piece:
// slate-900 card, slate-800 fields, white text, orange accents.
//
// It only draws the form. Each page keeps its own state and its own create()
// (they redirect differently afterwards), and passes them in.
// ---------------------------------------------------------------------------

import { Building2, Check, Loader2, Mail, Phone, Sparkles, X } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { BusinessTypeSelector } from "@/components/business-office/business-type-selector"
import { findBusinessType, needsTemplate } from "@/lib/companies/business-types"
import { cn } from "@/lib/utils"

export type CreateCompanyForm = { name: string; businessTypeId: string; email: string; phoneNumber: string }

const FIELD =
  "h-10 bg-slate-800/80 border-slate-600 text-white placeholder:text-slate-500 " +
  "focus-visible:border-orange-400 focus-visible:ring-orange-500/30 selection:bg-orange-500/40"

function Field({ label, required, icon: Icon, children }: {
  label: string; required?: boolean; icon?: React.ComponentType<{ className?: string }>; children: React.ReactNode
}) {
  return (
    <label className="block min-w-0 space-y-1.5">
      <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
        {label}{required && <span className="text-orange-400"> *</span>}
      </span>
      <span className="relative block">
        {Icon && <Icon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />}
        {children}
      </span>
    </label>
  )
}

export function CreateCompanyDialog({
  open, onOpenChange, form, setForm, withProjects, setWithProjects, saving, onCreate,
  namePlaceholder = "e.g. Great Favour Water Co.", footnote,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  form: CreateCompanyForm
  setForm: (next: CreateCompanyForm) => void
  withProjects: boolean
  setWithProjects: (v: boolean) => void
  saving: boolean
  onCreate: () => void
  namePlaceholder?: string
  /** Small line above the buttons, e.g. "Created under X; appears here and in your switcher." */
  footnote?: React.ReactNode
}) {
  const chosen = findBusinessType(form.businessTypeId)
  const templated = needsTemplate(chosen)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="gap-0 overflow-hidden border-slate-700 bg-slate-900 p-0 text-slate-100 shadow-2xl shadow-black/40 sm:max-w-xl"
      >
        {/* Header */}
        <div className="relative border-b border-slate-800 bg-gradient-to-br from-slate-800 via-slate-900 to-slate-900 px-6 pb-5 pt-6">
          <div className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-orange-500/10 blur-2xl" />
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="absolute right-4 top-4 rounded-md p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/40"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
          <div className="flex items-center gap-3 pr-8">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-orange-500/15 ring-1 ring-orange-400/30">
              <Building2 className="h-5 w-5 text-orange-400" />
            </span>
            <div className="min-w-0">
              <DialogTitle className="text-lg font-semibold text-white">Create new company</DialogTitle>
              <DialogDescription className="text-sm text-slate-400">
                Pick what kind of business it is, then give it a name.
              </DialogDescription>
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="space-y-4 px-6 py-5">
          <Field label="Business type" required>
            <BusinessTypeSelector
              tone="dark"
              value={form.businessTypeId}
              onSelect={(id) => setForm({ ...form, businessTypeId: id })}
            />
          </Field>

          {chosen && (
            <div className="rounded-lg border border-slate-700 border-l-2 border-l-orange-400 bg-slate-800/50 px-3 py-2.5">
              <div className="text-sm font-medium text-white">{chosen.label}</div>
              <div className="text-xs text-slate-400">{chosen.description}</div>
              {templated && (
                <div className="mt-1.5 flex items-start gap-1.5 text-xs text-orange-300/90">
                  <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  We&apos;ll set up the right menus and starter categories for this. You can change any of it later.
                </div>
              )}
            </div>
          )}

          {templated && (
            <button
              type="button"
              role="checkbox"
              aria-checked={withProjects}
              onClick={() => setWithProjects(!withProjects)}
              className={cn(
                "flex w-full items-start gap-3 rounded-lg border p-3 text-left transition",
                withProjects ? "border-orange-400/60 bg-orange-500/10" : "border-slate-700 bg-slate-800/40 hover:border-slate-600",
              )}
            >
              <span className={cn(
                "mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded border",
                withProjects ? "border-orange-400 bg-orange-500" : "border-slate-500",
              )}>
                {withProjects && <Check className="h-3 w-3 text-white" />}
              </span>
              <span>
                <span className="block text-sm font-medium text-white">Enable Projects &amp; Contracts</span>
                <span className="block text-xs text-slate-400">
                  Run several jobs or contracts inside one company, each with its own purchases, expenses, payments,
                  budget and profit. You can turn this on or off later in Business Features.
                </span>
              </span>
            </button>
          )}

          <Field label="Company name" required icon={Building2}>
            <Input className={cn(FIELD, "pl-9")} value={form.name} placeholder={namePlaceholder}
              onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Contact email" icon={Mail}>
              <Input type="email" className={cn(FIELD, "pl-9")} value={form.email} placeholder="name@company.com"
                onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </Field>
            <Field label="Phone" icon={Phone}>
              <Input className={cn(FIELD, "pl-9")} value={form.phoneNumber} placeholder="e.g. 024 123 4567"
                onChange={(e) => setForm({ ...form, phoneNumber: e.target.value })} />
            </Field>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-col-reverse gap-3 border-t border-slate-800 bg-slate-950/40 px-6 py-4 sm:flex-row sm:items-center">
          {footnote && <p className="text-xs text-slate-500 sm:mr-auto">{footnote}</p>}
          <div className="flex shrink-0 justify-end gap-2 sm:ml-auto">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="h-10 shrink-0 whitespace-nowrap rounded-lg border border-rose-500/50 px-4 text-sm font-medium text-rose-300 transition hover:bg-rose-600 hover:border-rose-600 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onCreate}
              disabled={saving}
              className="inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-emerald-600 px-5 text-sm font-semibold text-white shadow-lg shadow-emerald-600/25 transition hover:bg-emerald-500 disabled:opacity-60"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {saving ? "Creating…" : "Create"}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
