"use client"

// Hours to the first reply and to the fix, per priority. Used in Settings and on a plan.

import { Input } from "@/components/ui/input"
import { PRIORITIES, type Targets } from "@/lib/generic/software"

export function TargetsEditor({ value, onChange }: { value: Targets; onChange: (t: Targets) => void }) {
  return (
    <table className="w-full text-sm">
      <thead className="text-left text-xs text-slate-500"><tr><th className="py-1">Priority</th><th className="pr-2">First reply (hours)</th><th>Fixed (hours)</th></tr></thead>
      <tbody>
        {PRIORITIES.map((p) => (
          <tr key={p}>
            <td className="py-1 pr-2 text-slate-700">{p}</td>
            {(["reply", "fix"] as const).map((k) => (
              <td key={k} className="py-1 pr-2">
                <Input type="number" min="0" step="0.5" aria-label={`${p}, ${k === "reply" ? "first reply" : "fixed"}, hours`} value={value[p][k]}
                  onChange={(e) => onChange({ ...value, [p]: { ...value[p], [k]: Math.max(0, Number(e.target.value) || 0) } })} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
