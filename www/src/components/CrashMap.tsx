import { useEffect, useRef, useState } from 'react'
import { bboxOf } from '../lib/geo'
import { useFocus } from '../pages/shared'
import { crashMapUrl } from './CrashSection'

/** crashes.hccs.dev's map of every crash, framed on a place. Its embed mode (map only, the place outlined) is coming. */
export default function CrashMap({ jkey }: { jkey: string }) {
  const { feature } = useFocus(jkey)
  const ref = useRef<HTMLDivElement>(null)
  // The frame's width when first laid out sets the zoom; later resizes leave the camera alone.
  const [width, setWidth] = useState<number | null>(null)
  useEffect(() => { if (ref.current) setWidth(ref.current.offsetWidth) }, [])
  const url = feature && width ? crashMapUrl(bboxOf(feature), width) : null
  return (
    <div className="crash-map" ref={ref}>
      <div className="crash-map-head">
        <strong>Every crash here</strong>
        {url && <a href={url} target="_blank" rel="noreferrer">Open on crashes.hccs.dev</a>}
      </div>
      {url
        ? <iframe src={url} title="Crashes map, from crashes.hccs.dev" loading="lazy" />
        : <div className="crash-map-frame loading">Loading…</div>}
    </div>
  )
}
