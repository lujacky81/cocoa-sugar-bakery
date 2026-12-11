import { Link } from 'react-router'

export default function NotFound() {
  return (
    <section className="mx-auto flex max-w-5xl flex-col items-center gap-4 px-6 py-24 text-center">
      <h1 className="text-3xl font-bold">Page not found</h1>
      <Link to="/" className="underline hover:text-maroon-dark">
        Back to home
      </Link>
    </section>
  )
}
