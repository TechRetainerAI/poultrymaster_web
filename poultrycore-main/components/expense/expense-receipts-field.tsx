"use client"

// 689: any number of receipts on one expense. Pick several at once, take
// photos, remove one, choose the main one (shown first; it is also kept in the
// old single `receiptUrl`). Files are uploaded only when the expense is saved
// (uploadPendingReceipts), so an abandoned form leaves nothing behind.

import { useEffect, useMemo, useRef, useState } from "react"
import { Camera, ImageIcon, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { ImageViewer } from "@/components/medications/medicine-images"
import { uploadExpenseReceipt } from "@/lib/api/receipt-upload"
import { toReceiptViewUrl } from "@/lib/utils/expense-receipt"
import { getUserContext } from "@/lib/api/config"
import { getExpenseReceipts } from "@/lib/api/generic"
import { useToast } from "@/hooks/use-toast"
import { cn } from "@/lib/utils"

const MAX_BYTES = 4 * 1024 * 1024
const TYPES = ["image/jpeg", "image/png", "image/webp"]

/** A receipt already saved (url) or picked and not yet uploaded (file). */
export type ReceiptItem = { key: string; url?: string; file?: File; fileName?: string | null }

let seq = 0
const newKey = () => `r${Date.now().toString(36)}${(seq++).toString(36)}`

export function receiptItemsFromSaved(list: { url: string; fileName?: string | null }[]): ReceiptItem[] {
  return list.map((r) => ({ key: newKey(), url: r.url, fileName: r.fileName ?? null }))
}

/** Upload the picked files; returns the full ordered list to save. Throws with a readable message. */
export async function uploadPendingReceipts(items: ReceiptItem[]): Promise<{ url: string; fileName?: string | null }[]> {
  const farmId = getUserContext().farmId ?? ""
  const out: { url: string; fileName?: string | null }[] = []
  for (const it of items) {
    if (it.url) { out.push({ url: it.url, fileName: it.fileName ?? null }); continue }
    if (!it.file) continue
    const up = await uploadExpenseReceipt(it.file, farmId)
    if (!up.success || !up.path) throw new Error(`${it.file.name}: ${up.message ?? "could not upload the receipt."}`)
    out.push({ url: up.path, fileName: it.file.name })
  }
  return out
}

export function ExpenseReceiptsField({ value, onChange, disabled, label = "Receipts (optional)", readOnly = false }: {
  value: ReceiptItem[]
  onChange: (items: ReceiptItem[]) => void
  disabled?: boolean
  label?: string
  readOnly?: boolean
}) {
  const { toast } = useToast()
  const uploadRef = useRef<HTMLInputElement>(null)
  const cameraRef = useRef<HTMLInputElement>(null)
  const [view, setView] = useState<number | null>(null)
  const farmId = getUserContext().farmId ?? ""

  // Previews for picked files; revoked when the file leaves the list.
  const previews = useMemo(() => {
    const m = new Map<string, string>()
    for (const it of value) if (it.file) m.set(it.key, URL.createObjectURL(it.file))
    return m
  }, [value])
  useEffect(() => () => { previews.forEach((u) => URL.revokeObjectURL(u)) }, [previews])

  const srcOf = (it: ReceiptItem) => (it.file ? previews.get(it.key) ?? "" : toReceiptViewUrl(it.url, farmId) ?? it.url ?? "")
  const srcs = value.map(srcOf)

  function pick(files: FileList | null) {
    const added: ReceiptItem[] = []
    for (const file of Array.from(files ?? [])) {
      if (!TYPES.includes(file.type)) { toast({ title: `${file.name}: use a JPEG, PNG or WebP image`, variant: "destructive" }); continue }
      if (file.size > MAX_BYTES) { toast({ title: `${file.name} is larger than 4 MB`, variant: "destructive" }); continue }
      added.push({ key: newKey(), file, fileName: file.name })
    }
    if (added.length) onChange([...value, ...added])
  }

  return (
    <div className="space-y-2">
      {label && <Label className="text-sm font-medium text-slate-700">{label}</Label>}
      {!readOnly && (
        <>
          <p className="text-xs text-slate-500">
            Add as many as you need: JPEG, PNG or WebP, up to 4 MB each. The first is the main receipt.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input ref={uploadRef} type="file" multiple accept={TYPES.join(",")} className="hidden" disabled={disabled}
              onChange={(e) => { pick(e.target.files); e.target.value = "" }} />
            <input ref={cameraRef} type="file" accept={TYPES.join(",")} capture="environment" className="hidden" disabled={disabled}
              onChange={(e) => { pick(e.target.files); e.target.value = "" }} aria-label="Take photo with camera" />
            <Button type="button" variant="outline" size="sm" className="gap-2" disabled={disabled} onClick={() => uploadRef.current?.click()}>
              <ImageIcon className="h-4 w-4" /> Upload images
            </Button>
            <Button type="button" variant="outline" size="sm" className="gap-2" disabled={disabled} onClick={() => cameraRef.current?.click()}>
              <Camera className="h-4 w-4" /> Take photo
            </Button>
            {value.length > 0 && <span className="text-xs text-slate-500">{value.length} receipt{value.length === 1 ? "" : "s"}</span>}
          </div>
        </>
      )}
      {value.length === 0 ? (
        readOnly ? <p className="text-sm text-slate-500">No receipt attached.</p> : null
      ) : (
        <div className="flex flex-wrap gap-3 pt-1">
          {value.map((it, i) => (
            <div key={it.key} className="relative">
              <button type="button" onClick={() => setView(i)} className="block" aria-label={`View receipt ${i + 1}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={srcs[i]} alt={`Receipt ${i + 1}`}
                  className={cn("h-24 w-24 rounded-lg border object-cover shadow-sm hover:opacity-90", disabled && "opacity-60")} />
              </button>
              {it.file && <span className="pointer-events-none absolute right-1 top-1 rounded bg-amber-500 px-1 text-[10px] font-medium text-white">New</span>}
              {!readOnly && (
                <button type="button" disabled={disabled} onClick={() => onChange(value.filter((x) => x.key !== it.key))}
                  aria-label={`Remove receipt ${i + 1}`}
                  className="absolute -right-2 -top-2 rounded-full bg-rose-600 p-1 text-white shadow hover:bg-rose-700"><X className="h-3.5 w-3.5" /></button>
              )}
              {i === 0
                ? <span className="pointer-events-none absolute bottom-1 left-1 rounded bg-blue-600 px-1.5 text-[10px] font-medium text-white">Main</span>
                : !readOnly && (
                  <button type="button" disabled={disabled} onClick={() => onChange([it, ...value.filter((x) => x.key !== it.key)])}
                    className="absolute bottom-1 left-1 rounded bg-white/90 px-1.5 text-[10px] font-medium text-slate-700 hover:bg-white">Make main</button>
                )}
            </div>
          ))}
        </div>
      )}
      <ImageViewer images={srcs} index={view} onIndex={setView} title="Receipt" />
    </div>
  )
}

/**
 * The receipt icon in a list row. Clicking it loads every receipt on the
 * expense and opens them in the full-size viewer (arrows to move between
 * them). Falls back to the main receipt when the list cannot be read.
 */
export function ExpenseReceiptsButton({ expenseId, mainUrl }: { expenseId: number; mainUrl?: string | null }) {
  const farmId = getUserContext().farmId
  const mainSrc = toReceiptViewUrl(mainUrl, farmId)
  const [srcs, setSrcs] = useState<string[]>([])
  const [view, setView] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  if (!mainSrc) return null

  const open = async (e: React.MouseEvent) => {
    e.preventDefault(); e.stopPropagation()
    setLoading(true)
    let list: string[] = []
    try {
      const saved = await getExpenseReceipts(expenseId)
      list = saved.map((r) => toReceiptViewUrl(r.url, farmId)).filter((u): u is string => !!u)
    } catch { /* older API: only the main receipt */ }
    setSrcs(list.length > 0 ? list : [mainSrc])
    setView(0)
    setLoading(false)
  }

  return (
    <>
      <button type="button" onClick={open} disabled={loading}
        className="inline-flex shrink-0 text-blue-600 hover:text-blue-800 disabled:opacity-50" title="View receipts">
        <ImageIcon className="h-4 w-4" />
      </button>
      <ImageViewer images={srcs} index={view} onIndex={setView} title="Receipt" />
    </>
  )
}
