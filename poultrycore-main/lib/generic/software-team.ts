// The employees who work on a software, one of them the team lead.

export interface TeamChoice { ids: number[]; lead: number | null }
export const NO_TEAM: TeamChoice = { ids: [], lead: null }

/** In or out. The first one chosen leads until somebody else is picked; a lead who leaves is replaced. */
export function toggleMember(t: TeamChoice, id: number): TeamChoice {
  const ids = t.ids.includes(id) ? t.ids.filter((x) => x !== id) : [...t.ids, id]
  return { ids, lead: t.lead != null && ids.includes(t.lead) ? t.lead : ids[0] ?? null }
}

export const teamOf = (team: { staffId: number; isLead: boolean }[]): TeamChoice => {
  const ids = team.map((t) => t.staffId)
  return { ids, lead: team.find((t) => t.isLead)?.staffId ?? ids[0] ?? null }
}

/** "Ama Serwaa Boss" gives "AB". */
export const initials = (name: string) => {
  const words = name.trim().split(/\s+/).filter(Boolean)
  return ((words[0]?.[0] ?? "?") + (words.length > 1 ? words[words.length - 1][0] : "")).toUpperCase()
}
