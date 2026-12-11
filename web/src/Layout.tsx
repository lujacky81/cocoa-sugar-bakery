import { Link, Outlet } from 'react-router'
import logo from './assets/logo.png'
import { useCart } from './lib/cart.ts'

const SHOW_FOOTER = false

export default function Layout() {
  const count = useCart().reduce((n, l) => n + l.quantity, 0)
  return (
    <div className="flex min-h-screen flex-col font-sans antialiased">
      <header className="border-b border-olive-dark/30">
        <nav className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-2 sm:px-6">
          <Link to="/" aria-label="Cocoa Sugar Bakery home" className="shrink-0">
            {/* The image has transparent space around the lettering; the size allows for it. */}
            <img src={logo} alt="Cocoa Sugar Bakery" width={1356} height={468} className="h-11 w-auto sm:h-16" />
          </Link>
          <div className="flex items-center gap-3 sm:gap-6">
          <Link to="/shop" className="whitespace-nowrap text-sm font-medium uppercase tracking-normal hover:text-maroon-dark sm:tracking-wide">
            Shop
          </Link>
          <Link to="/cart" className="whitespace-nowrap text-sm font-medium uppercase tracking-normal hover:text-maroon-dark sm:tracking-wide">
            Cart{count > 0 && <span className="ml-1 rounded-full bg-maroon px-2 py-0.5 text-xs text-cream">{count}</span>}
          </Link>
          <a
            href="https://www.instagram.com/cocoasugarbakery"
            target="_blank"
            rel="noopener noreferrer"
            className="whitespace-nowrap text-sm font-medium uppercase tracking-normal hover:text-maroon-dark sm:tracking-wide"
          >
            Follow us
          </a>
          </div>
        </nav>
      </header>

      <main className="flex-1">
        <Outlet />
      </main>

      {/* Footer: hidden for now. Set SHOW_FOOTER to true and add content (e.g. social links) to use it. */}
      {SHOW_FOOTER && <footer className="border-t border-olive-dark/30 py-6 text-center text-sm text-olive-muted" />}
    </div>
  )
}
