"use client"

import * as React from "react"
import { Checkbox, CheckboxGroup, CheckboxIndicator } from "@ui-sdk/react/checkbox"
import { Check } from "lucide-react"

import { cn } from "@/lib/utils"

interface CheckboxTileOption {
  value: string
  label: string
  icon?: React.ReactNode
  testId?: string
}

interface CheckboxTileGroupProps {
  name: string
  value: string[]
  options: readonly CheckboxTileOption[]
  onValueChange: (value: string[]) => void
  disabled?: boolean
  className?: string
  "aria-label"?: string
  "data-testid"?: string
}

function CheckboxTileGroup({
  name,
  value,
  options,
  onValueChange,
  disabled,
  className,
  ...groupProps
}: CheckboxTileGroupProps): React.ReactNode {
  return (
    <CheckboxGroup
      name={name}
      value={value}
      disabled={disabled}
      onValueChange={(next) => onValueChange(next)}
      className={cn("grid gap-2 sm:grid-cols-2", className)}
      {...groupProps}
    >
      {options.map((option) => (
        <Checkbox
          key={option.value}
          value={option.value}
          data-testid={option.testId}
          className="group flex w-full cursor-pointer items-center gap-3 rounded-lg border border-line bg-card px-3 py-2.5 text-left text-sm text-ink transition-colors hover:border-muted-text hover:bg-surface focus-visible:ring-2 focus-visible:ring-ink/20 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 data-checked:border-ink data-checked:bg-surface"
        >
          <span className="flex size-4 shrink-0 items-center justify-center rounded border border-muted-text transition-colors group-data-checked:border-ink group-data-checked:bg-ink">
            <CheckboxIndicator className="text-on-ink">
              <Check className="size-3" strokeWidth={3} />
            </CheckboxIndicator>
          </span>
          {option.icon}
          <span className="min-w-0 truncate font-medium">{option.label}</span>
        </Checkbox>
      ))}
    </CheckboxGroup>
  )
}

export { CheckboxTileGroup }
