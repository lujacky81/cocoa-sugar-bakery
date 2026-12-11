import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router'
import './index.css'
import Layout from './Layout.tsx'
import Admin from './pages/Admin.tsx'
import Cart from './pages/Cart.tsx'
import Events from './pages/Events.tsx'
import Home from './pages/Home.tsx'
import NotFound from './pages/NotFound.tsx'
import OrderConfirmation from './pages/OrderConfirmation.tsx'
import Product from './pages/Product.tsx'
import Shop from './pages/Shop.tsx'

const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: '/', element: <Home /> },
      { path: '/shop', element: <Shop /> },
      { path: '/events', element: <Events /> },
      { path: '/product/:slug', element: <Product /> },
      { path: '/cart', element: <Cart /> },
      { path: '/order/confirmation', element: <OrderConfirmation /> },
      { path: '/admin', element: <Admin /> },
      { path: '*', element: <NotFound /> },
    ],
  },
])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)
