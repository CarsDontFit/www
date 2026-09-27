import { useEffect, useState } from 'react'

const cache = new Map<string, Promise<unknown>>()

/** Fetch + cache a static JSON file (module-level, shared across hooks). `''` skips. */
export function useJson<T>(url: string): T | null {
  const [data, setData] = useState<T | null>(null)
  useEffect(() => {
    setData(null)
    if (!url) return
    let cancelled = false
    let p = cache.get(url)
    if (!p) {
      p = fetch(url).then((r) => {
        if (!r.ok) throw new Error(`${url}: ${r.status}`)
        return r.json()
      })
      cache.set(url, p)
    }
    p.then((d) => { if (!cancelled) setData(d as T) }).catch(() => cache.delete(url))
    return () => { cancelled = true }
  }, [url])
  return data
}
