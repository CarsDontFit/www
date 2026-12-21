import { FloatingPortal, offset, shift, useFloating } from '@floating-ui/react'
import type { SpeedDialTooltipProps } from 'use-kbd'

/** Tooltips for the `SpeedDial` buttons, to their left. */
export default function SDTooltip({ title, anchor }: SpeedDialTooltipProps) {
  const { refs, floatingStyles } = useFloating({
    elements: { reference: anchor },
    placement: 'left',
    middleware: [offset(8), shift({ padding: 8 })],
  })
  return (
    <FloatingPortal>
      <div ref={refs.setFloating} className="toggle-tooltip" style={floatingStyles}>{title}</div>
    </FloatingPortal>
  )
}
