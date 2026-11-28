"use client"

import * as React from "react"
import { Radio, RadioGroup as RadioGroupRoot, RadioIndicator } from "@ui-sdk/react/radio"

import { cn } from "@/lib/utils"

interface RadioCardOption<T extends string> {
  value: T
  label: string
  hint?: string
  testId?: string
}

interface RadioCardGroupProps<T extends string> {
  name: string
  value: T
  options: readonly RadioCardOption<T>[]
  onValueChange: (value: T) => void
  disabled?: boolean
  className?: string
  "aria-label"?: string
}

function RadioCardGroup<T extends string>({
  name,
  value,
  options,
  onValueChange,
  disabled,
  className,
  "aria-label": ariaLabel,
}: RadioCardGroupProps<T>): React.ReactNode {
  return (
    <RadioGroupRoot<T>
      name={name}
      value={value}
      disabled={disabled}
      aria-label={ariaLabel}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next)
      }}
      className={cn("grid gap-2", className)}
    >
      {options.map((option) => (
        <Radio
          key={option.value}
          value={option.value}
          data-testid={option.testId}
          className="group flex w-full cursor-pointer items-start gap-3 rounded-xl border border-line bg-card px-4 py-3 text-left transition-colors hover:border-muted-text hover:bg-surface focus-visible:ring-2 focus-visible:ring-ink/20 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 data-checked:border-ink data-checked:bg-surface"
        >
          <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border border-muted-text transition-colors group-data-checked:border-ink group-data-checked:bg-ink">
            <RadioIndicator className="size-1.5 rounded-full bg-on-ink" />
          </span>
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-sm font-semibold text-ink">{option.label}</span>
            {option.hint === undefined ? null : (
              <span className="text-xs text-muted-text">{option.hint}</span>
            )}
          </span>
        </Radio>
      ))}
    </RadioGroupRoot>
  )
}

export { RadioCardGroup }
