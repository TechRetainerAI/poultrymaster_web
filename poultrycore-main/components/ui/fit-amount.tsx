import * as React from "react"
import { cn } from "@/lib/utils"

/** An amount on a scorecard: it keeps its size and only gets smaller when it is too long for its card. */
export function FitAmount({ children, max = "1.5rem", className }: { children: React.ReactNode; max?: string; className?: string }) {
  const text = typeof children === "string" || typeof children === "number" ? String(children) : ""
  return (
    <div className="w-full min-w-0" style={{ containerType: "inline-size" }}>
      <div className={cn("whitespace-nowrap", className)} style={text ? { fontSize: `min(${max}, ${(100 / (text.length * 0.66)).toFixed(2)}cqw)` } : undefined}>{children}</div>
    </div>
  )
}
