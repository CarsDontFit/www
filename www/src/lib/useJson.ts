import { useEffect, useState } from 'react'

const cache = new Map<string, Promise<unknown>>()
/** What `cache`'s promises resolved to, so a page that's remounted has its data on first render. */
const loaded = new Map<string, unknown>()

/** Fetch + cache a static JSON file (module-level, shared across hooks). `''` skips. */
export function useJson<T>(url: string): T | null {
  const [got, setGot] = useState<{ url: string; data: T } | null>(null)
  useEffect(() => {
    if (!url || loaded.has(url)) return
    let cancelled = false
    let p = cache.get(url)
    if (!p) {
      p = fetch(url).then((r) => {
        if (!r.ok) throw new Error(`${url}: ${r.status}`)
        return r.json()
      })
      cache.set(url, p)
    }
    p.then((data) => {
      loaded.set(url, data)
      if (!cancelled) setGot({ url, data: data as T })
    }).catch(() => cache.delete(url))
    return () => { cancelled = true }
  }, [url])
  if (!url) return null
  return (loaded.get(url) as T | undefined) ?? (got?.url === url ? got.data : null)
}
