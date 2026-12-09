"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Eye,
  ExternalLink,
  Film,
  ListVideo,
  Maximize2,
  Minimize2,
  Play,
  PlayCircle,
  RefreshCw,
  Settings,
  Youtube,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { YouTubePlayer } from "@/components/videos/youtube-player"
import { SuggestSearch, type Suggestion } from "@/components/help/suggest-search"
import { Highlighted } from "@/components/help/help-entry-card"
import { cn } from "@/lib/utils"
import type { ChannelFeed, ChannelVideo } from "@/lib/help/poultry-videos"

async function loadFeed(): Promise<ChannelFeed | null> {
  const res = await fetch("/api/youtube-videos")
  // 404: no playlist or channel set -- shown as "no videos", not as a fault.
  if (res.status === 404) return null
  if (!res.ok) throw new Error("feed-unavailable")
  return res.json()
}

function uploadedOn(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })
}

/** "3 days ago", the way YouTube labels a video's age. */
function timeAgo(iso: string): string {
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return ""
  const days = Math.floor((Date.now() - then) / 86_400_000)
  if (days < 1) return "Today"
  if (days < 2) return "Yesterday"
  if (days < 7) return `${days} days ago`
  if (days < 30) return `${Math.floor(days / 7)} wk ago`
  if (days < 365) return `${Math.floor(days / 30)} mo ago`
  return `${Math.floor(days / 365)} yr ago`
}

const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 })

function viewsLabel(v: ChannelVideo): string {
  return v.views == null ? "" : `${compact.format(v.views)} view${v.views === 1 ? "" : "s"}`
}

const AUTOPLAY_KEY = "poultry-videos-autoplay"

// /poultry-videos is poultry-only through the company-type guard's "/poultry-"
// prefix, so there is no farm-type redirect here.
/** The Support Videos content, without the page chrome: /poultry-videos and /support render it. */
export function SupportVideosView() {
  const [searchQuery, setSearchQuery] = useState("")
  const [currentId, setCurrentId] = useState<string | null>(null)
  // The player loads only once someone presses play, so opening the page
  // does not start a video with sound.
  const [started, setStarted] = useState(false)
  const [autoplayNext, setAutoplayNext] = useState(true)
  const [showMore, setShowMore] = useState(false)
  // Theater mode widens the player to the full content width. YouTube picks
  // its resolution mainly from the player's rendered size, so a bigger box
  // makes it start at a higher quality (the IFrame API can no longer be told
  // to pin a resolution -- setPlaybackQuality / vq are ignored by YouTube).
  const [theater, setTheater] = useState(false)
  const playerRef = useRef<HTMLDivElement>(null)

  // New videos arrive on their own: the route re-reads the playlist's feed
  // every 5 minutes.
  const { data: feed, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ["poultry-videos"],
    queryFn: loadFeed,
    staleTime: 60 * 1000,
  })
  const videos = useMemo(() => feed?.videos ?? [], [feed])

  useEffect(() => {
    try {
      if (localStorage.getItem(AUTOPLAY_KEY) === "off") setAutoplayNext(false)
    } catch {
      // Defaults stand.
    }
  }, [])

  // Pick the video named in ?v= (a shared link), else the newest one.
  useEffect(() => {
    if (videos.length === 0 || currentId) return
    const asked = new URLSearchParams(window.location.search).get("v")
    const found = asked && videos.some((v) => v.id === asked)
    setCurrentId(found ? asked : videos[0].id)
  }, [videos, currentId])

  const current = videos.find((v) => v.id === currentId) ?? null
  const currentIndex = current ? videos.indexOf(current) : -1

  const play = useCallback(
    (id: string) => {
      setCurrentId(id)
      setStarted(true)
      setShowMore(false)
      const url = new URL(window.location.href)
      url.searchParams.set("v", id)
      window.history.replaceState(null, "", url)
      // On a phone the playlist sits under the player, so bring it back into view.
      const top = playerRef.current?.getBoundingClientRect().top ?? 0
      if (top < 0 || top > window.innerHeight / 2) playerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
    },
    [],
  )

  /** Puts a video in the player without starting it (search picks use this). */
  const cue = useCallback((id: string) => {
    setCurrentId(id)
    setStarted(false)
    setShowMore(false)
    const url = new URL(window.location.href)
    url.searchParams.set("v", id)
    window.history.replaceState(null, "", url)
    setTimeout(() => playerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 60)
  }, [])

  const handleEnded = useCallback(() => {
    if (!autoplayNext) return
    const next = videos[currentIndex + 1]
    if (next) play(next.id)
  }, [autoplayNext, videos, currentIndex, play])

  const toggleAutoplay = (on: boolean) => {
    setAutoplayNext(on)
    try {
      localStorage.setItem(AUTOPLAY_KEY, on ? "on" : "off")
    } catch {
      // Applies to this visit only.
    }
  }

  const words = useMemo(() => searchQuery.toLowerCase().split(/\s+/).filter(Boolean), [searchQuery])
  const shown = useMemo(() => {
    return videos.filter((v) => {
      const text = `${v.title} ${v.description}`.toLowerCase()
      return words.every((w) => text.includes(w))
    })
  }, [videos, words])

  // Suggestions under the search box: the best title matches first. Picking
  // one puts it in the player, ready to play -- it does not start it.
  const suggestions: Suggestion[] = useMemo(() => {
    if (words.length === 0) return []
    const scored = videos
      .map((v) => {
        const title = v.title.toLowerCase()
        const text = `${title} ${v.description.toLowerCase()}`
        if (!words.every((w) => text.includes(w))) return null
        const score = words.reduce((n, w) => n + (title.includes(w) ? 2 : 1), 0)
        return { v, score }
      })
      .filter((x): x is { v: ChannelVideo; score: number } => x !== null)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6)
    return scored.map(({ v }) => ({
      key: v.id,
      group: "Videos",
      title: v.title,
      matched: words,
      sub: [viewsLabel(v), timeAgo(v.published)].filter(Boolean).join(" · "),
      icon: (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`https://i.ytimg.com/vi/${v.id}/default.jpg`} alt="" className="h-8 w-12 shrink-0 rounded-md object-cover" />
      ),
    }))
  }, [videos, words])

  const stats = useMemo(() => {
    const hasViews = videos.some((v) => v.views != null)
    const totalViews = videos.reduce((sum, v) => sum + (v.views ?? 0), 0)
    const monthAgo = Date.now() - 30 * 86_400_000
    const recent = videos.filter((v) => new Date(v.published).getTime() >= monthAgo).length
    return { hasViews, totalViews, recent, newest: videos[0] }
  }, [videos])


  const prev = currentIndex > 0 ? videos[currentIndex - 1] : null
  const next = currentIndex >= 0 ? videos[currentIndex + 1] ?? null : null
  const youtubeUrl = feed?.playlistUrl || feed?.channelUrl

  return (
    <div className="w-full space-y-8">
      {/* ------------------------------------------------ hero */}
      <section className="relative z-30 rounded-2xl border border-slate-200 bg-gradient-to-br from-white via-slate-50 to-rose-50/70 px-6 py-8 sm:px-10 sm:py-10">
        <div className="grid items-center gap-8 md:grid-cols-[minmax(0,1fr)_15rem] lg:grid-cols-[minmax(0,1fr)_19rem]">
          <div className="space-y-4">
            <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">Support Videos</h1>
            <p className="max-w-xl text-sm leading-relaxed text-slate-600">
              Short videos that show each job in the system from start to finish. Search for what you want to do, or pick one from the playlist.
            </p>
            {videos.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1">
                  <Film className="h-3.5 w-3.5 text-red-600" /> {videos.length} video{videos.length === 1 ? "" : "s"}
                </span>
                {stats.newest && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1">
                    <CalendarDays className="h-3.5 w-3.5 text-amber-600" /> Latest {timeAgo(stats.newest.published).toLowerCase()}
                    {stats.recent > 0 && <span className="text-slate-400">· {stats.recent} new this month</span>}
                  </span>
                )}
                {stats.hasViews && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1">
                    <Eye className="h-3.5 w-3.5 text-blue-600" /> {compact.format(stats.totalViews)} views
                  </span>
                )}
              </div>
            )}
            <div className="flex max-w-xl flex-col gap-3 pt-1 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <SuggestSearch
                  size="lg"
                  query={searchQuery}
                  onQueryChange={setSearchQuery}
                  suggestions={suggestions}
                  onPick={(sg) => {
                    setSearchQuery("")
                    cue(sg.key)
                  }}
                  placeholder="e.g. record a sale"
                  label="Search videos"
                  emptyText="No video matches yet. Try other words."
                />
              </div>
            </div>
            {youtubeUrl && (
              <a
                href={youtubeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-red-700 hover:underline"
              >
                <Youtube className="h-4 w-4" /> {feed?.playlistUrl ? "Open the playlist on YouTube" : "Visit our YouTube channel"}
              </a>
            )}
          </div>
          <VideoArt className="hidden w-full md:block" />
        </div>
      </section>

      {isLoading ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
          <Skeleton className="aspect-video w-full rounded-2xl" />
          <div className="space-y-3">
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="flex gap-3">
                <Skeleton className="aspect-video w-40 shrink-0 rounded-lg" />
                <div className="flex-1 space-y-2 py-1">
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-3 w-1/2" />
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : isError ? (
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-white py-16 text-center">
          <p className="font-medium text-slate-700">The videos could not be loaded</p>
          <p className="text-sm text-slate-500">Check your internet connection and try again.</p>
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={cn("mr-2 h-4 w-4", isFetching && "animate-spin")} /> Try again
          </Button>
        </div>
      ) : videos.length === 0 ? (
        <div className="space-y-2 rounded-2xl border border-slate-200 bg-white py-16 text-center">
          <PlayCircle className="mx-auto h-10 w-10 text-slate-300" />
          <p className="font-medium text-slate-700">No videos yet</p>
          <p className="text-sm text-slate-500">New videos will show here as soon as we post them.</p>
        </div>
      ) : (
        /* Watch area: player on the left, playlist on the right. Theater
           mode gives the player the full width (a bigger player = a sharper
           picture) and drops the playlist below it. */
        <div
          className={cn(
            "grid items-start gap-6",
            theater ? "grid-cols-1" : "lg:grid-cols-[minmax(0,1fr)_380px] xl:grid-cols-[minmax(0,1fr)_420px]",
          )}
        >
          <div className="min-w-0 scroll-mt-6 space-y-4" ref={playerRef}>
            {/* Controls above the player, like the setup guide's Next. */}
            {current && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-sm">
                <span className="inline-flex items-center gap-2 text-sm text-slate-600">
                  <span className="rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-semibold text-red-700">
                    Video {currentIndex + 1} of {videos.length}
                  </span>
                </span>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" disabled={!prev} onClick={() => prev && play(prev.id)}>
                    <ChevronLeft className="mr-1 h-4 w-4" /> Previous
                  </Button>
                  <Button size="sm" className="bg-red-600 text-white hover:bg-red-700" disabled={!next} onClick={() => next && play(next.id)}>
                    Next <ChevronRight className="ml-1 h-4 w-4" />
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setTheater((t) => !t)}
                    aria-pressed={theater}
                    title={theater ? "Exit theater mode" : "Theater mode (bigger, sharper picture)"}
                  >
                    {theater ? <Minimize2 className="h-4 w-4 sm:mr-1" /> : <Maximize2 className="h-4 w-4 sm:mr-1" />}
                    <span className="hidden sm:inline">{theater ? "Shrink" : "Theater"}</span>
                  </Button>
                </div>
              </div>
            )}

            <div
              className={cn(
                "aspect-video overflow-hidden rounded-2xl bg-black shadow-sm",
                theater && "mx-auto w-full max-w-[min(100%,142vh)]",
              )}
            >
              {current && started ? (
                <YouTubePlayer key={current.id} videoId={current.id} title={current.title} onEnded={handleEnded} />
              ) : current ? (
                <button
                  type="button"
                  onClick={() => play(current.id)}
                  className="group relative h-full w-full focus:outline-none focus-visible:ring-4 focus-visible:ring-red-500"
                  aria-label={`Play ${current.title}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`https://i.ytimg.com/vi/${current.id}/hqdefault.jpg`} alt="" className="h-full w-full object-cover opacity-90" />
                  <span className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/25 transition-colors group-hover:bg-black/35">
                    <span className="flex h-16 w-24 items-center justify-center rounded-2xl bg-red-600 shadow-lg transition-colors group-hover:bg-red-700">
                      <Play className="h-9 w-9 fill-white text-white" />
                    </span>
                    <span className="rounded-full bg-black/60 px-3 py-1 text-xs font-medium text-white">Press to play</span>
                  </span>
                </button>
              ) : null}
            </div>

            {current && (
              <>
                <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start">
                  <div className="min-w-0">
                    <h2 className="text-xl font-semibold leading-snug text-slate-900">{current.title}</h2>
                    <p className="mt-1 text-sm text-slate-500">
                      {[viewsLabel(current), uploadedOn(current.published)].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <Button asChild variant="ghost" size="sm" className="shrink-0 self-start text-slate-600">
                    <a href={`https://www.youtube.com/watch?v=${current.id}`} target="_blank" rel="noopener noreferrer">
                      <ExternalLink className="mr-1 h-4 w-4" /> Watch on YouTube
                    </a>
                  </Button>
                </div>

                {current.description && (
                  <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
                    <p className={cn("whitespace-pre-line", !showMore && "line-clamp-3")}>{current.description}</p>
                    {current.description.length > 200 || current.description.split("\n").length > 3 ? (
                      <button type="button" onClick={() => setShowMore((s) => !s)} className="mt-2 font-semibold text-slate-900 hover:underline">
                        {showMore ? "Show less" : "...more"}
                      </button>
                    ) : null}
                  </div>
                )}

                {/* YouTube picks the resolution and ignores requests from our
                    code to pin it, so point viewers at the player's own menu. */}
                <p className="flex items-start gap-2 text-xs text-slate-500">
                  <Settings className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    Picture blurry? Tap the <span className="font-semibold text-slate-700">gear</span> on the video, then{" "}
                    <span className="font-semibold text-slate-700">Quality → 720p</span> or higher. Theater or full screen gives the sharpest picture.
                  </span>
                </p>
              </>
            )}
          </div>

          {/* ------------------------------------------------ playlist */}
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="space-y-3 border-b border-slate-200 p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-2 font-semibold text-slate-900">
                  <ListVideo className="h-4 w-4 text-red-600" /> Playlist
                </p>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600">
                  Autoplay next
                  <Switch checked={autoplayNext} onCheckedChange={toggleAutoplay} aria-label="Play the next video automatically" />
                </label>
              </div>
              {words.length > 0 && (
                <p className="flex items-center justify-between text-xs text-slate-500">
                  <span>
                    {shown.length} match{shown.length === 1 ? "" : "es"} for &ldquo;{searchQuery.trim()}&rdquo;
                  </span>
                  <button type="button" onClick={() => setSearchQuery("")} className="font-medium text-red-700 hover:underline">
                    Clear
                  </button>
                </p>
              )}
            </div>

            <ol className="max-h-[70vh] overflow-y-auto p-2 lg:max-h-[calc(100vh-12rem)]">
              {shown.length === 0 ? (
                <li className="py-10 text-center text-sm text-slate-500">No videos match.</li>
              ) : (
                shown.map((v) => {
                  const isCurrent = v.id === currentId
                  const n = videos.indexOf(v) + 1
                  return (
                    <li key={v.id}>
                      <button
                        type="button"
                        onClick={() => play(v.id)}
                        aria-current={isCurrent ? "true" : undefined}
                        className={cn(
                          "group flex w-full items-start gap-3 rounded-xl p-2 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500",
                          isCurrent ? "bg-red-50 ring-1 ring-red-200" : "hover:bg-slate-100",
                        )}
                      >
                        <span
                          className={cn(
                            "mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums",
                            isCurrent ? "bg-red-600 text-white" : "bg-slate-100 text-slate-500",
                          )}
                        >
                          {n}
                        </span>
                        <div className="relative aspect-video w-36 shrink-0 overflow-hidden rounded-lg bg-slate-200">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={`https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`} alt="" loading="lazy" className="h-full w-full object-cover" />
                          {isCurrent ? (
                            <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-[11px] font-semibold uppercase tracking-wide text-white">
                              {started ? "Now playing" : "Up next"}
                            </span>
                          ) : (
                            <span className="absolute inset-0 flex items-center justify-center bg-black/25 opacity-0 transition-opacity group-hover:opacity-100">
                              <Play className="h-7 w-7 fill-white text-white drop-shadow" />
                            </span>
                          )}
                        </div>
                        <div className="min-w-0 py-0.5">
                          <p className={cn("line-clamp-2 text-sm font-semibold leading-snug", isCurrent ? "text-red-700" : "text-slate-900")}>
                            <Highlighted text={v.title} matched={words} />
                          </p>
                          <p className="mt-1 text-xs text-slate-500">{[viewsLabel(v), timeAgo(v.published)].filter(Boolean).join(" · ")}</p>
                        </div>
                      </button>
                    </li>
                  )
                })
              )}
            </ol>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * The hero picture: a video window with a play button and a progress bar, in
 * the page's red. Inline so it costs no download.
 * Decorative only.
 */
function VideoArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 280 210" className={className} aria-hidden="true">
      <circle cx="145" cy="105" r="92" className="fill-rose-100/60" />
      {/* window */}
      <rect x="50" y="36" width="180" height="128" rx="12" className="fill-white stroke-slate-200" strokeWidth="2" />
      <rect x="62" y="48" width="156" height="88" rx="8" className="fill-slate-800" />
      {/* play button */}
      <rect x="118" y="76" width="44" height="32" rx="9" className="fill-red-600" />
      <path d="M134 84 l14 8 l-14 8 z" className="fill-white" />
      {/* progress */}
      <rect x="62" y="146" width="156" height="6" rx="3" className="fill-slate-200" />
      <rect x="62" y="146" width="96" height="6" rx="3" className="fill-red-500" />
      <circle cx="158" cy="149" r="5" className="fill-white stroke-red-500" strokeWidth="2" />
      {/* playlist cards */}
      <rect x="196" y="12" width="66" height="22" rx="6" className="fill-white stroke-slate-200" strokeWidth="1.5" />
      <rect x="201" y="17" width="20" height="12" rx="3" className="fill-slate-300" />
      <rect x="226" y="19" width="30" height="3.5" rx="1.75" className="fill-slate-300" />
      <rect x="226" y="25" width="20" height="3.5" rx="1.75" className="fill-slate-200" />
    </svg>
  )
}
