import { toast } from "@/hooks/use-toast"
import { READ_ONLY_MESSAGE } from "@/lib/iam/read-only"

/**
 * A save / approve / reverse the API refused for lack of permission
 * (IamEnforcementFilter answers 403 with code "forbidden"). Pages each word
 * their own failures ("Could not save") and many hide the reason, so the
 * refusal is announced once, in plain words, by the two places every request
 * passes: the fetch watcher in PageAccessGuard and the axios client. A 403 from
 * a business rule has no code "forbidden" and keeps the page's own message.
 */
const ACTION_WORDS: Record<string, string> = {
  create: "add records",
  edit: "change records",
  delete: "delete records",
  approve: "approve",
  reverse: "reverse records",
  export: "export",
}

let lastAt = 0

/**
 * Should a refused request be announced? Writes always; a read only when the
 * refusal is read-only (734_Enock: an export is a GET), because a refused
 * plain read is a page the person cannot open, which the page guard shows.
 */
export function shouldAnnounceRefusal(method: string, body: unknown): boolean {
  const m = method.toUpperCase()
  if (m !== "GET" && m !== "HEAD") return true
  return (body as { code?: unknown } | null)?.code === "read_only"
}

export function announceRefusal(body: unknown) {
  const b = body as { code?: unknown; message?: unknown; requiredPermission?: unknown } | null
  if (!b || (b.code !== "forbidden" && b.code !== "read_only")) return
  const now = Date.now()
  if (now - lastAt < 1500) return // one toast for a burst of refused calls
  lastAt = now
  if (b.code === "read_only") {
    toast({
      title: "Read-only access",
      description: typeof b.message === "string" && b.message ? b.message : READ_ONLY_MESSAGE,
    })
    return
  }
  const action = typeof b.requiredPermission === "string" ? b.requiredPermission.split(".").pop() : undefined
  toast({
    variant: "destructive",
    title: "Not allowed",
    description: action && ACTION_WORDS[action]
      ? `You do not have permission to ${ACTION_WORDS[action]} on this page. Ask your company administrator if you need it.`
      : typeof b.message === "string" && b.message ? b.message : "You do not have permission to do this.",
  })
}
