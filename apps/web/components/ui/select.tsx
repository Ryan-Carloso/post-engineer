"use client"

import * as React from "react"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select"
import { Check, ChevronDown } from "lucide-react"

import { cn } from "@/lib/utils"

interface SelectFieldOption {
  value: string
  label: string
  disabled?: boolean
}

interface SelectFieldProps {
  id?: string
  value: string | null
  options: SelectFieldOption[]
  onValueChange: (value: string) => void
  disabled?: boolean
  placeholder?: string
  className?: string
  "aria-label"?: string
  "data-testid"?: string
}

function SelectField({
  value,
  options,
  onValueChange,
  disabled,
  placeholder,
  className,
  ...triggerProps
}: SelectFieldProps) {
  return (
    <Select<string, false>
      value={value}
      items={options}
      placeholder={placeholder}
      disabled={disabled}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next)
      }}
    >
      <SelectTrigger
        className={cn(
          "flex w-full items-center justify-between gap-2 rounded-lg border border-line bg-card px-3.5 py-2.5 text-left text-sm text-ink transition-colors focus:border-ink focus:ring-2 focus:ring-ink/10 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 data-placeholder:text-faint [&>span]:line-clamp-1",
          className
        )}
        {...triggerProps}
      >
        <SelectValue />
        <ChevronDown aria-hidden className="size-4 shrink-0 opacity-50" />
      </SelectTrigger>
      <SelectContent
        sideOffset={4}
        alignItemWithTrigger={false}
        className="z-50 m-0 max-h-[min(var(--available-height),20rem)] min-w-(--anchor-width) origin-(--transform-origin) motion-menu overflow-x-hidden overflow-y-auto overscroll-contain rounded-xl border border-line bg-popover p-1 text-popover-foreground shadow-lg outline-none"
      >
        {options.map((option) => (
          <SelectItem
            key={option.value}
            value={option.value}
            disabled={option.disabled}
            className="relative flex w-full cursor-default items-center rounded-lg py-1.5 pr-2 pl-8 text-sm outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-sunken data-highlighted:text-primary"
          >
            <SelectItemIndicator className="absolute left-2 flex size-3.5 items-center justify-center">
              {option.value === value && <Check aria-hidden className="size-4" />}
            </SelectItemIndicator>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export { SelectField }
