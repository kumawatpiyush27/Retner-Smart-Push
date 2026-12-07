// Retner SmartPush for Hydrogen — the three lines to add to app/root.jsx
// (shown on the Hydrogen skeleton's root.jsx; keep everything else as it is).
import {Await, useRouteLoaderData} from '@remix-run/react';
import {Suspense} from 'react';
import {RetnerSmartPush} from '~/components/RetnerSmartPush';          // (1) import

export function Layout({children}) {
  const data = useRouteLoaderData('root');                              // (2) root loader data: cart + customer
  return (
    <html lang="en">
      <head>{/* …unchanged… */}</head>
      <body>
        {/* …your PageLayout / children, unchanged… */}
        {children}

        {/* (3) Retner popup: cart is deferred in the skeleton, so resolve it first */}
        <Suspense fallback={null}>
          <Await resolve={data?.cart} errorElement={null}>
            {(cart) => (
              <RetnerSmartPush
                storeKey="rsk_YOUR_KEY_HERE"
                cart={cart}
                customer={data?.customer ?? null}
              />
            )}
          </Await>
        </Suspense>
      </body>
    </html>
  );
}

// Optional, on product pages (app/routes/products.$handle.jsx): tell Retner which
// product is open so browse-abandonment and back-in-stock automations work.
//   import {useEffect} from 'react';
//   useEffect(() => { window.RetnerPush?.setProduct(product); return () => window.RetnerPush?.setProduct(null); }, [product]);
