import { useState, type ReactNode } from 'react'
import {
  useFloating,
  useHover,
  useInteractions,
  offset,
  flip,
  shift,
  FloatingPortal,
} from '@floating-ui/react'
import './Toggle.scss'

/** Option values: strings, or booleans for on/off pairs (e.g. 2D / 3D). */
export type ToggleValue = string | boolean

export interface ToggleOption<V extends ToggleValue = string> {
  value: V
  label: ReactNode
  tooltip?: string
  disabled?: boolean
}

interface ToggleProps<V extends ToggleValue = string> {
  options: ToggleOption<V>[]
  value: V
  onChange: (value: V) => void
  prefix?: ReactNode
}

function TooltipButton<V extends ToggleValue>({
  opt,
  active,
  onClick,
}: {
  opt: ToggleOption<V>
  active: boolean
  onClick: () => void
}) {
  const [open, setOpen] = useState(false)
  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    placement: 'bottom',
    middleware: [offset(6), flip(), shift({ padding: 8 })],
  })
  const hover = useHover(context)
  const { getReferenceProps, getFloatingProps } = useInteractions([hover])

  return (
    <>
      <button
        ref={refs.setReference}
        className={active ? 'active' : ''}
        disabled={opt.disabled}
        onClick={onClick}
        {...getReferenceProps()}
      >
        {opt.label}
      </button>
      {opt.tooltip && open && (
        <FloatingPortal>
          <div
            ref={refs.setFloating}
            className="toggle-tooltip"
            style={floatingStyles}
            {...getFloatingProps()}
          >
            {opt.tooltip}
          </div>
        </FloatingPortal>
      )}
    </>
  )
}

export default function Toggle<V extends ToggleValue>({
  options,
  value,
  onChange,
  prefix,
}: ToggleProps<V>) {
  return (
    <div className="toggle">
      {prefix && <span className="toggle-prefix">{prefix}</span>}
      {options.map((opt) => (
        <TooltipButton
          key={String(opt.value)}
          opt={opt}
          active={opt.value === value}
          onClick={() => { if (!opt.disabled) onChange(opt.value) }}
        />
      ))}
    </div>
  )
}

interface ToggleSetProps<V extends string = string> {
  options: ToggleOption<V>[]
  values: V[]
  onChange: (values: V[]) => void
  prefix?: ReactNode
}

/** Multi-select variant: each button toggles its value in/out of `values`. */
export function ToggleSet<V extends string>({
  options,
  values,
  onChange,
  prefix,
}: ToggleSetProps<V>) {
  return (
    <div className="toggle">
      {prefix && <span className="toggle-prefix">{prefix}</span>}
      {options.map((opt) => {
        const active = values.includes(opt.value)
        return (
          <TooltipButton
            key={String(opt.value)}
            opt={opt}
            active={active}
            onClick={() => {
              if (opt.disabled) return
              onChange(active ? values.filter((v) => v !== opt.value) : [...values, opt.value])
            }}
          />
        )
      })}
    </div>
  )
}
