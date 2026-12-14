// After signing in again: back to the page (and company) the person was on
// when the session ended. Only if they still have that company: the server
// decides that (ended companies are left out of /Companies/mine, and
// /Companies/switch refuses them).
import { getMyCompanies, switchCompany } from "@/lib/api/companies"
import { useAuthStore } from "@/lib/store/auth-store"
import { takeReturnTo } from "./session-client"

export async function resumeAfterSignIn(): Promise<string | null> {
  const back = takeReturnTo(localStorage.getItem("userId"))
  if (!back) return null
  if (!back.farmId) return back.path
  try {
    const mine = await getMyCompanies()
    const company = mine.find((c) => c.farmId === back.farmId)
    if (!company) return null
    const res = await switchCompany(company.farmId)
    useAuthStore.getState().setActiveCompany(res.farmId, res.farmName, company.type, res.accessToken.token)
    return back.path
  } catch {
    return null
  }
}
