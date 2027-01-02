// A new employee whose username or email somebody has already (Generic form). Usernames are shared by all companies.

/** "... Username 'may' is already taken." -> userName. Null: some other problem. */
export function clashOf(message: string | null | undefined): "userName" | "email" | null {
  const m = message ?? ""
  if (!/already (taken|exists|in use|used)|is taken/i.test(m)) return null
  // An email may be named as such or simply shown.
  return /user ?name/i.test(m) ? "userName" : /e-?mail/i.test(m) ? "email" : null
}

/** Other names to try. Whether they are free is only known when the form is sent. */
export function otherUserNames(taken: string, first: string, last: string): string[] {
  const clean = (x: string) => x.trim().toLowerCase().replace(/[^a-z0-9]/g, ""), f = clean(first), l = clean(last), base = taken.replace(/\d+$/, "").replace(/_+$/, "") || f
  return [...new Set([f && l && `${f}_${l}`, f && l && `${f[0]}${l}`, `${base}_${new Date().getFullYear() % 100}`, `${base}_work`])].filter((x): x is string => !!x && x !== taken.toLowerCase()).slice(0, 3)
}
