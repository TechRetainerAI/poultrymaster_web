"use client"

// Medicine pictures (552): up to 3 per medicine, the first is the main one.
// One editor (Add medication, product details) and one full-size viewer
// (everywhere a picture is shown), so they look and behave the same.

import { useState } from "react"
import { ChevronLeft, ChevronRight, ImageIcon, Upload, X } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useToast } from "@/hooks/use-toast"
import { MAX_MEDICINE_IMAGES } from "@/lib/api/medications"
import { cn } from "@/lib/utils"

const TYPES = ["image/jpeg", "image/png", "image/webp"]

export function MedicineImagesEditor({ value, onChange, readOnly = false, size = "md" }: {
  value: string[]
  onChange: (images: string[]) => void
  readOnly?: boolean
  size?: "sm" | "md"
}) {
  const { toast } = useToast()
  const [view, setView] = useState<number | null>(null)
  const box = size === "sm" ? "h-24 w-24" : "h-32 w-32"

  function pick(files: FileList | null) {
    const room = MAX_MEDICINE_IMAGES - value.length
    const list = Array.from(files ?? [])
    if (list.length > room) {
      toast({ title: `Up to ${MAX_MEDICINE_IMAGES} pictures`, description: room > 0 ? `Only the first ${room} were added.` : "Remove one to add another.", variant: "destructive" })
    }
    for (const file of list.slice(0, Math.max(room, 0))) {
      if (!TYPES.includes(file.type)) { toast({ title: `${file.name}: choose a JPG, PNG or WebP picture`, variant: "destructive" }); continue }
      if (file.size > 2 * 1024 * 1024) { toast({ title: `${file.name} is larger than 2 MB`, variant: "destructive" }); continue }
      const reader = new FileReader()
      reader.onload = () => onChangeAppend(reader.result as string)
      reader.readAsDataURL(file)
    }
  }
  // Files are read one by one; append against the latest list.
  const latest = { current: value }
  latest.current = value
  function onChangeAppend(img: string) {
    if (latest.current.length >= MAX_MEDICINE_IMAGES) return
    latest.current = [...latest.current, img]
    onChange(latest.current)
  }

  const slots = readOnly ? Math.max(value.length, 1) : MAX_MEDICINE_IMAGES
  return (
    <div className="flex flex-col items-center gap-3">
      <div className="flex flex-wrap justify-center gap-3">
        {Array.from({ length: slots }).map((_, i) => value[i] ? (
          <div key={i} className="relative">
            <button type="button" onClick={() => setView(i)} className="block" aria-label={`View picture ${i + 1}`}>
              <img src={value[i]} alt={`Medicine picture ${i + 1}`} className={cn(box, "rounded-lg border object-cover shadow-sm hover:opacity-90")} />
            </button>
            {!readOnly && (
              <button type="button" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label={`Remove picture ${i + 1}`}
                className="absolute -right-2 -top-2 rounded-full bg-rose-600 p-1 text-white shadow hover:bg-rose-700"><X className="h-3.5 w-3.5" /></button>
            )}
            {i === 0
              ? <span className="pointer-events-none absolute bottom-1 left-1 rounded bg-violet-600 px-1.5 text-[10px] font-medium text-white">Main</span>
              : !readOnly && (
                <button type="button" onClick={() => onChange([value[i], ...value.filter((_, j) => j !== i)])}
                  className="absolute bottom-1 left-1 rounded bg-white/90 px-1.5 text-[10px] font-medium text-slate-700 hover:bg-white">Make main</button>
              )}
          </div>
        ) : (
          <div key={i} className={cn(box, "flex flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 text-slate-400")}>
            <ImageIcon className="mb-1 h-8 w-8" /><span className="text-xs">No image</span>
          </div>
        ))}
      </div>
      {!readOnly && (
        <>
          <label className={cn("inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium",
            value.length >= MAX_MEDICINE_IMAGES ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-slate-50")}>
            <input type="file" multiple accept={TYPES.join(",")} className="hidden" disabled={value.length >= MAX_MEDICINE_IMAGES}
              onChange={(e) => { pick(e.target.files); e.target.value = "" }} />
            <Upload className="h-4 w-4" /> Upload Images
          </label>
          <p className="text-xs text-slate-500">Up to {MAX_MEDICINE_IMAGES} pictures — JPG, PNG or WebP, max 2 MB each. The main picture shows on Medicine Stock.</p>
        </>
      )}
      <ImageViewer images={value} index={view} onIndex={setView} />
    </div>
  )
}

/** Full-size viewer with previous / next. */
export function ImageViewer({ images, index, onIndex, title }: {
  images: string[]; index: number | null; onIndex: (i: number | null) => void; title?: string
}) {
  const n = images.length
  return (
    <Dialog open={index != null && n > 0} onOpenChange={(o) => !o && onIndex(null)}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{title ?? "Picture"} {index != null && n > 1 ? `· ${index + 1} of ${n}` : ""}</DialogTitle>
          <DialogDescription className="sr-only">Full-size medicine picture</DialogDescription>
        </DialogHeader>
        {index != null && images[index] && (
          <div className="relative flex items-center justify-center">
            <img src={images[index]} alt={`Picture ${index + 1}`} className="max-h-[70vh] w-auto rounded-lg object-contain" />
            {n > 1 && (
              <>
                <button type="button" onClick={() => onIndex((index - 1 + n) % n)} aria-label="Previous picture"
                  className="absolute left-1 rounded-full bg-white/90 p-2 shadow hover:bg-white"><ChevronLeft className="h-5 w-5" /></button>
                <button type="button" onClick={() => onIndex((index + 1) % n)} aria-label="Next picture"
                  className="absolute right-1 rounded-full bg-white/90 p-2 shadow hover:bg-white"><ChevronRight className="h-5 w-5" /></button>
              </>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
