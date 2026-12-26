"use client"

// 734_Enock: tells a read-only employee, on every page, why there are no
// Add / Edit / Delete / Approve / Reverse / Export buttons. Shown only while
// they are read-only in the ACTIVE company; nothing for anyone else.

import { Eye } from "lucide-react"
import { useReadOnly } from "@/hooks/use-read-only"
import { READ_ONLY_MESSAGE } from "@/lib/iam/read-only"
import { cn } from "@/lib/utils"

export function ReadOnlyHeaderBadge({ className, block = false }: { className?: string; block?: boolean }) {
  const readOnly = useReadOnly()
  if (!readOnly) return null
  return (
    <span
      role="status"
      title={READ_ONLY_MESSAGE}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full bg-sky-500/15 px-2.5 py-1 text-xs font-medium text-sky-200 ring-1 ring-sky-400/40",
        block && "w-full justify-center rounded-md",
        className,
      )}
    >
      <Eye className="h-3.5 w-3.5" aria-hidden />
      Read-only access
      {block && <span className="font-normal text-sky-300/90">: you can look, not change</span>}
    </span>
  )
}
