"use client"

// Which Generic modules to show, and what to call them.
//
// The sidebar, the top nav and the mobile bar all need the same two answers, so
// they share one hook and one in-memory cache keyed by farm. Without the cache
// switching pages would refetch the settings three times per render pass.
//
// Two deliberate defaults:
//   - While loading, and if the request fails, `settings` is null and
//     `showNew` is FALSE. A menu item that flickers in and out is worse than
//     one that appears a moment late.
//   - `labels` falls back to the neutral vocabulary, so a Generic company that
//     predates templates reads exactly as it does today.

import { useEffect, useRef, useState } from "react"
import { useAuthStore } from "@/lib/store/auth-store"
import { getUserContext } from "@/lib/api/config"
import {
  getModuleSettings, getBusinessTemplate, getBusinessSettings,
  type GenericModuleSettings, type GenericBusinessSettings,
} from "@/lib/api/generic-subscriptions"
import { hasSubscriptions, templateLabels, type TemplateLabels } from "@/lib/generic/template-labels"
import { getSharingMode, type SharingMode } from "@/lib/api/generic-partners"
import { getTaskRights } from "@/lib/api/generic-tasks"
import { getWorkSettings } from "@/lib/api/generic-work"
import { myDayOn } from "@/lib/generic/work"

interface Cached {
  settings: GenericModuleSettings | null
  industry: string | null
  /** The MODULE BUNDLE -- "SubscriptionServiceBusiness" and friends. */
  business: string | null
  /** Company policy and defaults (251). Null while loading or on failure. */
  businessSettings: GenericBusinessSettings | null
  /** 586: Automatic / Formal profit sharing (Partnership & Capital on only). Null while loading or on failure. */
  partnerSharingMode: SharingMode | null
  /** 757 to 759: Employee Management is on, with sessions, tasks or the daily report. False while loading or on failure. */
  workOn: boolean
  /** 758: tasks are on as well. */
  workTasks: boolean
  /** 760: this login looks after the tasks of others: the owner, an admin, or the lead of a software. */
  leadsTeam: boolean
}

// Module-level, not React state: three components mount at once and must not
// each fire their own pair of requests.
const cache = new Map<string, Cached>()
const inflight = new Map<string, Promise<Cached>>()
// Goes up on every invalidate: an answer asked for before it is out of date and must not be kept.
let generation = 0
const listeners = new Set<() => void>()

export async function loadGenericModules(farmId: string): Promise<Cached> {
  const hit = cache.get(farmId)
  if (hit) return hit

  const running = inflight.get(farmId)
  if (running) return running

  const asked = generation
  let p!: Promise<Cached>
  p = (async () => {
    // Three requests, one round of them, cached per farm -- the sidebar, the
    // top nav, the mobile bar and the dashboard all ask on the same render.
    const [settings, template, businessSettings, work] = await Promise.all([
      // Asked twice before giving up: without these two the business type's own menu cannot be drawn.
      getModuleSettings().catch(() => getModuleSettings()).catch(() => null),
      getBusinessTemplate().catch(() => getBusinessTemplate()).catch(() => null),
      getBusinessSettings().catch(() => null),
      getWorkSettings().catch(() => null),
    ])
    // 586: the Profit Allocations menu item exists only under Formal sharing
    const partnerSharingMode = settings?.enablePartnerships
      ? await getSharingMode().then((m) => m.mode).catch(() => null)
      : null
    const tasksOn = Boolean(work?.isOn && work.tasksOn)
    const rights = tasksOn ? await getTaskRights().catch(() => null) : null
    const value: Cached = {
      settings,
      industry: template?.genericIndustryTemplate ?? null,
      business: template?.genericBusinessTemplate ?? null,
      businessSettings,
      partnerSharingMode,
      workOn: myDayOn(work),
      workTasks: tasksOn,
      leadsTeam: Boolean(rights && (rights.isAdmin || rights.leadOf.length > 0)),
    }
    if (inflight.get(farmId) === p) inflight.delete(farmId)
    // The requests go to the ACTIVE company. After a switch halfway, this may be another company's
    // answer: never keep it under this one's id.
    if (getUserContext().farmId !== farmId) return value
    // The settings or the business type changed while this was being read: read again.
    if (asked !== generation) return loadGenericModules(farmId)
    // Keep a full answer only. A failed read would otherwise hide the business type's own menu until
    // the browser is refreshed; now the next page asks again.
    if (settings && template) cache.set(farmId, value)
    return value
  })()

  inflight.set(farmId, p)
  return p
}

/** Drop the cache for a farm and refresh the menus on screen — call after settings or the business type change. */
export function invalidateGenericModules(farmId?: string) {
  generation++
  if (farmId) {
    cache.delete(farmId)
    inflight.delete(farmId)
  } else {
    cache.clear()
    inflight.clear()
  }
  listeners.forEach((l) => l())
}

export interface GenericModulesResult {
  settings: GenericModuleSettings | null
  industry: string | null
  /** Which bundle this company runs. Null for a company that predates templates. */
  business: string | null
  /** True when this company bills on a schedule -- it gets the subscription dashboard. */
  isSubscriptionBusiness: boolean
  /** Company policy and defaults. Null while loading and on failure. */
  businessSettings: GenericBusinessSettings | null
  /** 586: Automatic / Formal profit sharing; null while loading, on failure or with partnerships off. */
  partnerSharingMode?: SharingMode | null
  /** 757 to 759: sessions, tasks or the daily report are on, so My day is in the menu. False while loading or on failure. */
  workOn?: boolean
  workTasks?: boolean
  /** 760: Team tasks is in the menu. */
  leadsTeam?: boolean
  /**
   * Whether to show a dashboard card. TRUE while loading and on failure: these
   * gate cards a company already sees, and a card that flickers out is worse
   * than one shown a moment early.
   */
  showCard: (key: keyof GenericBusinessSettings) => boolean
  labels: TemplateLabels
  isLoading: boolean
  /**
   * Whether to show a NEW nav item gated on a module setting. False while
   * loading and on failure — the existing Generic items are never gated on
   * this, because retro-fitting gates would take away access people have today.
   */
  showNew: (key: keyof GenericModuleSettings) => boolean
  /**
   * Whether to show a nav item that is ALREADY visible to everyone today and
   * has just been given a toggle. TRUE while loading and on failure, which is
   * the opposite of showNew and for the opposite reason: hiding a menu item
   * someone has been using because a settings request failed is a regression,
   * where a new item appearing a moment late is not.
   */
  showExisting: (key: keyof GenericModuleSettings) => boolean
}

export function useGenericModules(): GenericModulesResult {
  const activeFarmId = useAuthStore((s) => s.activeFarmId)
  const activeFarmType = useAuthStore((s) => s.activeFarmType)
  const isGeneric = activeFarmType === "Generic"

  const [state, setState] = useState<Cached>(() =>
    activeFarmId
      ? cache.get(activeFarmId) ?? { settings: null, industry: null, business: null, businessSettings: null, partnerSharingMode: null, workOn: false, workTasks: false, leadsTeam: false }
      : { settings: null, industry: null, business: null, businessSettings: null, partnerSharingMode: null, workOn: false, workTasks: false, leadsTeam: false },
  )
  const [isLoading, setIsLoading] = useState(isGeneric && !cache.get(activeFarmId ?? ""))
  const [refresh, setRefresh] = useState(0)
  const loadedFor = useRef<string | null>(null)

  useEffect(() => {
    const again = () => setRefresh((n) => n + 1)
    listeners.add(again)
    return () => { listeners.delete(again) }
  }, [])

  useEffect(() => {
    if (!isGeneric || !activeFarmId) {
      setState({ settings: null, industry: null, business: null, businessSettings: null, partnerSharingMode: null, workOn: false, workTasks: false, leadsTeam: false })
      setIsLoading(false)
      return
    }
    let alive = true
    // A refresh of the same company keeps what is on screen until the new answer is in.
    if (loadedFor.current !== activeFarmId) setIsLoading(true)
    loadGenericModules(activeFarmId)
      .then((v) => {
        if (!alive) return
        loadedFor.current = activeFarmId
        setState(v)
      })
      .finally(() => {
        if (alive) setIsLoading(false)
      })
    return () => {
      alive = false
    }
  }, [isGeneric, activeFarmId, refresh])

  return {
    settings: state.settings,
    industry: state.industry,
    business: state.business,
    // Falls back to the subscriptions toggle for a company templated before
    // genericbusinesstemplate was stamped: if it has subscriptions on, the
    // subscription dashboard is the one it wants.
    isSubscriptionBusiness:
      hasSubscriptions(state.business) || Boolean(state.settings?.enableSubscriptions),
    labels: templateLabels(state.industry),
    businessSettings: state.businessSettings,
    partnerSharingMode: state.partnerSharingMode,
    workOn: state.workOn,
    workTasks: state.workTasks,
    leadsTeam: state.leadsTeam,
    isLoading,
    showNew: (key) => Boolean(state.settings?.[key]),
    showExisting: (key) => {
      const v = state.settings?.[key]
      return v === undefined || v === null ? true : Boolean(v)
    },
    showCard: (key) => {
      const v = state.businessSettings?.[key]
      return v === undefined || v === null ? true : Boolean(v)
    },
  }
}
