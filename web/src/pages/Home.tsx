import { useEffect, useState } from 'react'

type ApiStatus = 'checking' | 'ok' | 'down'

export default function Home() {
  const [api, setApi] = useState<ApiStatus>('checking')

  useEffect(() => {
    fetch('/api/health')
      .then((res) => setApi(res.ok ? 'ok' : 'down'))
      .catch(() => setApi('down'))
  }, [])

  return (
    <section className="mx-auto flex max-w-5xl flex-col items-center gap-6 px-6 py-24 text-center">
      <h1 className="text-5xl font-bold tracking-tight text-maroon">Cocoa Sugar Bakery</h1>
      <p className="max-w-md text-lg text-olive-muted">
        Our new website is on its way. Online ordering for pickup in Coppell and Lake Worth is
        coming soon.
      </p>
      <span className="rounded-full bg-accent px-6 py-3 font-semibold text-white opacity-60">
        Order now (coming soon)
      </span>
      <p className="text-xs text-olive-muted" data-testid="api-status">
        API: {api}
      </p>
    </section>
  )
}
