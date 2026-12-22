import Toggle from './Toggle'
import { LAYOUTS, type PageLayout } from '../lib/layout'

/** Switch between page designs (an experiment: compare them on real pages). */
export default function LayoutPicker({ layout, onChange }: { layout: PageLayout; onChange: (l: PageLayout) => void }) {
  return (
    <div className="layout-picker">
      <Toggle prefix="layout" options={LAYOUTS} value={layout} onChange={onChange} />
    </div>
  )
}
