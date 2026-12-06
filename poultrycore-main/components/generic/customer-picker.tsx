"use client"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import type { GenericCustomer } from "@/lib/api/generic"

/**
 * Reusable customer picker dropdown for industry pages.
 * When a customer is selected, their name and phone auto-fill the form.
 * Selecting "__none__" clears the link for manual entry.
 */
export function CustomerPicker({
  customers,
  value,
  onChange,
  label = "Customer (from records)",
}: {
  customers: GenericCustomer[]
  value: string
  onChange: (customerId: string, customer: GenericCustomer | null) => void
  label?: string
}) {
  return (
    <div>
      <Label>{label}</Label>
      <Select
        value={value}
        onValueChange={(v) => {
          if (v === "__none__") { onChange("", null); return }
          const c = customers.find((c) => String(c.genericCustomerId) === v) ?? null
          onChange(v, c)
        }}
      >
        <SelectTrigger><SelectValue placeholder="Pick a customer..." /></SelectTrigger>
        <SelectContent>
          <SelectItem value="__none__">— None (manual entry) —</SelectItem>
          {customers.map((c) => (
            <SelectItem key={c.genericCustomerId} value={String(c.genericCustomerId)}>
              {c.customerName}{c.phoneNumber ? ` (${c.phoneNumber})` : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
