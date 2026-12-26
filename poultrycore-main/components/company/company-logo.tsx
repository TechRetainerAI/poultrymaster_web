"use client"

// The active company's logo on React-built receipts and invoices (743).
// Nothing is rendered for a company without one.

import { useSyncExternalStore } from "react"
import { currentCompanyLogo, LOGO_STYLES, subscribeCompanyLogo, type LogoKind } from "@/lib/company/logo"
import { useAuthStore } from "@/lib/store/auth-store"

export const useCompanyLogo = () => useSyncExternalStore(subscribeCompanyLogo, currentCompanyLogo, () => null)

export function CompanyLogo({ kind = "header", withName }: { kind?: LogoKind; withName?: boolean }) {
  const logo = useCompanyLogo()
  const name = useAuthStore((s) => s.activeFarmName)
  if (!logo) return null
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element -- a data URL, copied into print windows */}
      <img src={logo} alt="" style={LOGO_STYLES[kind]} />
      {withName && <div style={{ fontWeight: 700, fontSize: "15px", textAlign: "center" }}>{name}</div>}
    </>
  )
}

/** Just the logo, on paper only, for report headers that already name the company. */
export function PrintLogo() {
  return <div className="mb-2 hidden print:block"><CompanyLogo /></div>
}

/** Logo and company name at the top of a page printed with the browser. Never on screen. */
export function PrintLogoHeader() {
  const logo = useCompanyLogo()
  const name = useAuthStore((s) => s.activeFarmName)
  if (!logo) return null
  return (
    <div className="mb-4 hidden items-center gap-3 border-b border-slate-200 pb-3 print:flex">
      <CompanyLogo />
      <div className="text-lg font-bold text-slate-900">{name}</div>
    </div>
  )
}
