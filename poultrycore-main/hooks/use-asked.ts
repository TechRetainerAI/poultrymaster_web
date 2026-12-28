"use client"

import { useEffect, useRef } from "react"

/** Runs `go` once when the page was opened with ?name=…, as soon as `ready`, and takes it out of the address. */
export function useAsked(name: string, ready: boolean, go: (value: string) => void) {
  const done = useRef(false)
  useEffect(() => {
    if (!ready || done.current) return
    done.current = true
    const url = new URL(window.location.href), v = url.searchParams.get(name)
    if (!v) return
    url.searchParams.delete(name)
    window.history.replaceState(window.history.state, "", url)
    go(v)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready])
}
