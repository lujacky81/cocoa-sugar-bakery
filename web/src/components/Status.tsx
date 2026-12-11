export function Loading() {
  return <p className="py-24 text-center text-olive-muted">Loading…</p>
}

export function LoadError({ message }: { message: string }) {
  return (
    <div className="py-24 text-center">
      <p className="font-semibold">Sorry, the menu couldn't be loaded.</p>
      <p className="text-sm text-olive-muted">{message}. Please refresh the page to try again.</p>
    </div>
  )
}
