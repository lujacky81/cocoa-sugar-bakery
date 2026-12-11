import { Link, Outlet } from 'react-router'

export default function Layout() {
  return (
    <div className="flex min-h-screen flex-col font-sans antialiased">
      <header className="border-b border-olive-dark/30">
        <nav className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <Link to="/" className="text-2xl font-bold tracking-tight text-maroon">
            Cocoa Sugar
          </Link>
          <div className="flex items-center gap-6">
          <Link to="/shop" className="text-sm font-medium uppercase tracking-wide hover:text-maroon-dark">
            Shop
          </Link>
          <a
            href="https://www.instagram.com/thechocolateedrop"
            target="_blank"
            rel="noopener noreferrer"
            className="text-sm font-medium uppercase tracking-wide hover:text-maroon-dark"
          >
            Follow us
          </a>
          </div>
        </nav>
      </header>

      <main className="flex-1">
        <Outlet />
      </main>

      <footer className="border-t border-olive-dark/30 py-6 text-center text-sm text-olive-muted">
        © Cocoa Sugar Bakery
      </footer>
    </div>
  )
}
