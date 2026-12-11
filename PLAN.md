# Cocoa Sugar Bakery: Custom Website Build Plan

**Goal:** Replace the Square Online site (cocoasugarbakery.square.site) with a custom site that keeps every current feature, so the design can be changed freely later.

**Priority right now:** Get every feature working. Keep the design simple and clean, using the current colors. Polish the design later.

**Out of scope for now:** Confirmation emails, until we see what Square sends for orders from the custom site.

---

## 1. Features to preserve

| # | Feature | How the custom site does it |
|---|---|---|
| 1 | Browse products: categories, search, sort, sizes (6pc/12pc), add-ons (Walnut/Pecan), photos, descriptions, featured items | The API reads Square's Catalog API and caches it briefly, so edits in Square appear within about a minute |
| 2 | Choose a pickup location, and see whether each item is available there | Square's Locations API, plus each item's location settings in Square's catalog |
| 3 | Pickup dates that follow each location's rules | Rules live in the admin page; the API's date logic applies them (section 5) |
| 4 | Pickup instructions for each location | Admin page setting; shown on the cart and confirmation pages. There is no curbside option: every pickup works the same way, with the customer meeting you at the address |
| 5 | "Text us" (name, phone, message), landing in Square Messages | Square's own widget script. Tested and working on a non-Square page on 2026-12-10 |
| 6 | Payment handled entirely by Square | Square Checkout API payment links: the customer pays on Square's page, and no card data touches the site |

## 2. Tech stack

Chosen for being simple, serverless, about $0/month, and built from long-lived, widely used parts. SST was dropped on 2026-12-11 because it is in maintenance mode.

| Part | Choice |
|---|---|
| Repo layout | One repository with npm workspaces: `web/` (frontend), `api/` (backend), `infra/` (AWS setup) |
| Frontend | Vite + React + TypeScript, React Router, Tailwind CSS. Built into static files |
| Backend API | Hono (TypeScript) on one AWS Lambda function, using Node.js's built-in `fetch`. Every `/api/*` route lives here |
| Infrastructure | **AWS CDK** (TypeScript, maintained by AWS):<br>- S3 bucket (private) for the built frontend<br>- CloudFront in front: `/api/*` goes to the Lambda Function URL, everything else to S3, and a CloudFront Function sends page routes to `index.html`<br>- Lambda for the API<br>- DynamoDB for admin settings (added in Phase 3) |
| Environments | Two CDK stacks: `dev` (Square sandbox) and `prod` (real Square), set with `-c stage=dev\|prod` |
| Secrets | SSM Parameter Store SecureString parameters (free standard tier) under `/cocoa-sugar-bakery/<stage>/…`. You set them with a small script that prompts for the value without showing it. The Lambda reads them at runtime and caches them |
| Square | The official `square` Node.js library, used only in the API. The access token never reaches the browser |
| Admin sign-in | One long admin password, stored only as a hash in SSM:<br>- the hash uses scrypt from Node's built-in `crypto` (N=2^17, r=8, p=1, 16-byte random salt), checked with a timing-safe comparison<br>- a successful login sets a signed (HMAC-SHA256, separate random secret), HttpOnly, Secure, SameSite=Strict session cookie that expires after 7 days<br>- failed logins are rate-limited and recorded in DynamoDB<br>- keeping `/admin` unlinked isn't treated as protection: the password is |
| Tests | Vitest for the pickup-date logic and the cart/order building |

**Cost guardrails:**
- Use the existing AWS account. Every resource gets the tag `project=cocoa-sugar-bakery` (set once in the CDK app). Turn it on as a cost allocation tag in Billing, so this site's costs can be seen on their own.
- Deploy with the dedicated IAM user `cocoa-sugar-deploy` (AWS CLI profile `cocoa`, region `us-east-1`).
- The account already has a $15 budget and Cost Anomaly Detection. After the first deploy, add a $1/$5 budget filtered to the project tag.
- Keep DNS at the domain registrar or Cloudflare. Route 53 costs $0.50/month.
- Nothing that bills by the hour or by the month (no API Gateway, NAT gateways, Secrets Manager or containers).

## 3. Where data lives

**Read from Square (read-only; edit it in Square and the site follows):**
- Items, variations, modifiers, categories, images, descriptions and prices
- Which locations sell each item; sold-out status and stock
- Location names, addresses, phone numbers and time zone

**Stored in the admin page (DynamoDB), one entry per Square location:**

| Setting | Coppell (current) | Lake Worth (current) |
|---|---|---|
| Pickup enabled | Yes | Yes |
| Pickup windows (weekday, start, end); more than one allowed | Sat 12:00–1:00 PM | Sun 2:00–3:00 PM |
| Order at least N days ahead | 2 | 3 |
| …by this cutoff time | 11:59 PM | 11:59 PM |
| Schedule up to M days ahead (the last day counts) | 14 | 15 |
| Closed dates | none | none |
| Pickup instructions | "Upon arrival park anywhere on the street…" | "Upon arrival find Suite 207…" |
| Time zone | America/Chicago | America/Chicago |

**Site-wide admin settings:**
- Featured items for the home page, chosen from the Square catalog. Square's API doesn't share Square Online's featured list.

Not included: a limit on orders per window (both locations have it off), a minimum order amount (off at both), and per-item prep times (not used).

## 4. Pages and API routes

**Pages (React Router, run in the browser):**

| Route | Purpose |
|---|---|
| `/` | Home: hero, featured items, "Order now" |
| `/shop` | All items, with category filter, search and sort |
| `/product/:slug` | Item detail: variation (required), modifiers (optional), quantity, pickup location, add to cart |
| `/cart` | Cart; choose location and pickup date/window; then "Checkout", which redirects to Square |
| `/order/confirmation` | Square redirects here after payment; shows pickup date, window and instructions |
| `/admin` | Sign-in required; edit the pickup settings, closed dates, instructions and featured items |

**API (Hono on Lambda, served under `/api`):**

| Route | Purpose |
|---|---|
| `GET /api/health` | Shows the API is up (Phase 1) |
| `GET /api/catalog` | Items, categories, images and availability per location, from Square. Cached briefly in Lambda memory and at CloudFront |
| `GET /api/locations` | Pickup locations: Square location details combined with each location's admin settings |
| `GET /api/pickup-dates?location=…` | Pickup dates and windows currently offered (section 5) |
| `POST /api/checkout` | Checks the cart and pickup choice, then creates the Square payment link |
| `POST /api/admin/login`, `POST /api/admin/logout`, `GET/PUT /api/admin/settings` | Admin login and settings |

The "Text us" widget goes in `web/index.html` so it appears on every page:

```html
<script id="sq-messages-plugin"
        src="https://conversations-production-f.squarecdn.com/v2/messages-plugin.js"
        data-seller-key="L6CJ3W54S7PN2"></script>
```

## 5. Pickup date logic

All calculations happen in the location's time zone, never the customer's.

For a location with settings `{windows, minDaysAhead N, cutoffTime T, maxDaysAhead M, closedDates}` and the current time `now`:

```
for each calendar date D from today through today + M (inclusive):
  skip if D's weekday has no pickup window
  skip if D is in closedDates
  deadline = (D − N days) at time T
  skip if now > deadline
  offer every window on D
```

The code lives in the API and runs on the server. The checkout route repeats the same check when it creates the payment link, so a stale page can't submit a date that is no longer allowed.

**Tests that must pass.** The first two come from Square's fulfillment calculator:
- Coppell, order placed Fri 12/11/2026 8:15 PM: earliest pickup is Sat 12/19 12:00–1:00 PM
- Lake Worth, order placed Fri 12/11/2026 8:30 PM: earliest pickup is Sun 12/20 2:00–3:00 PM
- Coppell, Thu 11:59 PM: that Saturday is still offered; Fri 12:00 AM: it isn't
- Coppell, ordering on a Saturday: the Saturday 14 days out is offered (last day counts)
- Lake Worth, ordering on a Saturday: the Sunday 15 days out is offered
- A closed date is never offered
- Daylight-saving changes don't move the deadlines

## 6. Checkout flow (Square Checkout API)

1. The cart is kept in the browser (localStorage). A cart belongs to **one pickup location**. Items not sold at that location are flagged and can't go through checkout.
2. `POST /api/checkout` receives the catalog variation IDs, modifier IDs and quantities, plus the location and pickup window.
   - **It never trusts prices from the browser.** Square prices the order from the catalog IDs.
   - It re-checks each item's availability at the location and re-checks the pickup date (section 5).
3. It calls `CreatePaymentLink` with an `order`:
   - `location_id`
   - `line_items`: the variation `catalog_object_id`, quantity, and modifiers
   - `fulfillments: [{ type: PICKUP, pickup_details: { schedule_type: SCHEDULED, pickup_at, pickup_window_duration: "PT1H", note } }]`
   - `checkout_options.redirect_url` set to `/order/confirmation`
   - an idempotency key
4. The browser is sent to the Square payment link. The order and payment appear in the Square Dashboard and POS.

To check during the build:
- ~~Whether Square's hosted checkout collects the pickup contact's name and phone.~~ It does (checked in Phase 5), and it fills the fulfillment `recipient`.
- How to tell which catalog items are meant to be shown online, using `ecom_visibility` / `channels` or a category rule. The shop should list the same 8 items it lists today.

## 7. Build phases

Each phase ends with something that runs.

0. **Accounts:** ✅ done on 2026-12-11 (see the checklist below). Costs are tracked separately in the existing AWS account and paid with the same card; there is no separate invoice.

### Phase 0 checklist (done)

Never paste tokens, secrets or keys into chat or commit them to the code. They go into SSM Parameter Store using the secrets script.

- **A. AWS:**
  - IAM user `cocoa-sugar-deploy` (AdministratorAccess) with CLI profile `cocoa` in `us-east-1`.
  - The existing account budget and Cost Anomaly Detection are already in place.
  - *After the first deploy:* turn on the `project` cost allocation tag and add a $1/$5 budget filtered to it.
- **B. Square Developer:**
  - Application created; the sandbox and production tokens are on its Credentials page.
  - *Phase 2:* add test items in the sandbox test account.
- **C. Admin password:** use at least 15 characters (a password manager can generate one). It's entered in Phase 3; only its hash is stored.
- **D. GitHub:** `https://github.com/lujacky81/cocoa-sugar-bakery` (SHA-1 object format).
- **E. Optional, can wait until launch:** a domain name.

### Phases 1–7

1. **Scaffold:**
   - `web/`, `api/` and `infra/` workspaces.
   - The palette (section 8) and layout with the "Text us" widget.
   - A `GET /api/health` route.
   - A CDK stack (S3 + CloudFront + Lambda). Deploy the `dev` stack and check the page and the health route at the CloudFront address.
   - Push the first commit.
2. **Catalog:**
   - The secrets script, and the Square sandbox token stored in SSM.
   - `GET /api/catalog`.
   - The shop, categories, search, sort and product page, read from the Square **sandbox**, with location availability and sold-out status.
   - *Notes from building it:*
     - Sold out comes from Square stock counts (variations that track inventory, 0 in stock at a location) and from the "sold out" toggle. The toggle can't be set through the API, so the sandbox test uses stock counts.
     - Pickup location IDs are set per stage in `infra/lib/site-stack.ts` until Phase 3 moves them into the admin settings.
     - Items aren't filtered by Square Online channel yet. Phase 6 decides this against the real catalog (`ONLINE_CHANNEL_ID`). *Decided in Phase 6: prod shows only the "Cocoa Sugar Bakery" channel, the same 8 items as the Square Online shop.*
3. **Admin:**
   - The DynamoDB table.
   - Password login (hash check, signed session cookie, rate limiting on failed logins, log out).
   - The settings form for per-location settings and featured items, filled with the current values from section 3.
   - *Notes from building it:*
     - One DynamoDB table (on-demand, capped at 50 reads/20 writes per second) holds the settings and the failed-login counters (which expire on their own).
     - Failed logins: 5 per visitor IP or 20 in total per 15 minutes, then sign-in pauses until the window ends. The IP comes from CloudFront's `CloudFront-Viewer-Address` header.
     - The session cookie works only under `/api/admin`. Changes must be sent as JSON, which blocks cross-site form posts.
     - Saving checks a version number, so two people editing at once can't silently overwrite each other.
     - `GET /api/catalog` now includes each location's pickup instructions and the featured items, so `GET /api/locations` wasn't needed.
4. **Pickup logic:** the section 5 code with its Vitest tests, and `GET /api/pickup-dates`.
   - *Notes from building it:* `api/src/pickup.ts`. Deadlines are checked to the minute, so a cutoff of 11:59 PM accepts orders until midnight. With a lead time of 0, windows that have already started today aren't offered. `isSlotAvailable` is the check checkout will repeat. The product page shows the next pickup and its order-by time for the chosen location.
5. **Cart and checkout:**
   - Cart, location and date selection, `POST /api/checkout`, payment links and the confirmation page.
   - Test it end to end in the Square sandbox.
   - *Notes from building it:*
     - Square's hosted checkout asks for phone, email, first and last name, and copies them into the pickup order's recipient (checked in the sandbox). The site collects no personal details.
     - The order is created as a DRAFT and becomes OPEN, with a tender, once paid.
     - The confirmation page reads the order ID from the address, or from the one saved when checkout started. If payment isn't recorded yet it checks again for about 10 seconds, and it empties the cart once the order is paid.
     - Square may only send customers back to the addresses in `SITE_URLS` (set per stage in `infra/lib/site-stack.ts`), so a payment link can't be made to redirect elsewhere.
     - Availability uses the catalog cached for a minute, so an item marked sold out less than a minute before checkout could still go through.
     - For Phase 6: check how website orders are labeled in the Dashboard and POS. In the sandbox the order source is the developer app's name.
6. **Production checks:**
   - Deploy the `prod` stack with the production token, then place one real small order at each location and refund them.
   - Confirm the order shows in the Dashboard/POS with the right pickup time and window.
   - Confirm the ticket prints when the order is placed.
   - Confirm what receipt or email the customer gets (this decides whether confirmation emails are needed).
   - Confirm "order ready" notifications still go out.
   - Confirm "Text us" works on the real domain.
   - *Notes from preparing it:*
     - `npm run square:check -- <dev|prod>` is a read-only look at the Square account: locations, sales channels and what the site would show.
     - The real account has 3 locations. "Apartment Pickup" (Coppell) and "Lake Worth Pickup" offer pickup; the Fort Worth location stays off the site.
     - Locations are shown by their city (Coppell, Lake Worth) rather than their Square names.
     - Sizes priced at the register (variable pricing) are left off the site, since they have no price to charge.
   - *Found in the real-order test:*
     - Orders show correctly in the Dashboard. But Square sends no "new order" email to the business, and its receipt has no pickup details: those emails come from Square Online, which these orders skip.
     - Quick fix (decided: no custom emails for now): the payment link's payment note holds the day, time, address and instructions (Square copies it to the payment and, per its docs, the buyer's confirmation). To confirm with one real order.
     - Confirmed with real orders: the payment note shows on Square's receipt email, but the email drops line breaks. So the note is one paragraph: "PICKUP: <day, window> at <address>. <instructions>", with list lines in the instructions joined by commas. No per-item pickup note (the user found it unnecessary).
     - Business alert: Square's "Square Payment Links" email arrives for every website order, about 10 minutes after payment. It shows the amount and customer, not the items or pickup time. (Its footer mentions the Daily Summary Email only as an alternative.)
     - Fallback if more is ever needed: our own emails (Square webhook + Amazon SES) with the domain in Phase 7.
7. **Launch:**
   - Connect the domain to CloudFront, with a free ACM certificate in us-east-1.
   - *Notes from launching it:*
     - Domain: cocoasugarbakery.com, bought at Cloudflare; DNS stays there. The certificate covers the bare domain and www. It was requested with the AWS CLI and validated by two CNAME records in Cloudflare, which must stay so it renews automatically. Its ARN is in `infra/lib/site-stack.ts`.
     - Cloudflare has CNAMEs for `@` and `www` pointing to the prod CloudFront address, set to "DNS only". Proxying was decided against for now: it would break the per-visitor admin sign-in limit and could be bypassed via the CloudFront address unless both are fixed in code first.
     - www and plain http both forward to https://cocoasugarbakery.com, keeping the path and query.
     - Square Online was unpublished on 2026-12-11. "Text us" still loads and sends on the new domain (checked on mobile data). The item channel stays active, so the site still shows its items.
     - Square offers no way to forward cocoasugarbakery.square.site to another domain; unpublishing was the chosen option.
     - On the owner's computer, Square's widget script (`messages-plugin.js`, 0.5 MB from Square's CDN) took 40–50 s to download. It was instant on mobile data and from elsewhere, so this is local to that network or browser, not the site.
   - Before unpublishing the Square Online site, confirm "Text us" doesn't depend on it being published: test the widget once with it unpublished.
   - Then unpublish it, or point it to the new site.

## 8. Visual design (first version)

Simple and clean, using the colors of the current site. It doesn't need to match the current layout.

| Use | Color |
|---|---|
| Page background (olive) | `#C2B63A` |
| Brand / headings / main text (maroon) | `#5D1624` |
| Maroon hover / darker accent | `#6E1224` |
| Dark olive (borders, secondary buttons) | `#736C28` |
| Muted olive text | `#585221` |
| Accent (pink-purple, "Order now") | `#D269E6` |
| Light surface (cards, modals) | `#F5EFF0` |

- **Font:** Inter.
- **Logo:** reuse the current logo image (download it from the Square site's media).

## 9. Risks and open items

- **"Text us" widget:** Square doesn't document using it on outside sites, so it could change without notice. Keep a simple backup contact form ready to add if the widget stops working.
- **Pickup rules exist in two places:** when the Square Online site is retired, the admin page becomes the only source. Until then, a change made in one place must be copied to the other.
- **Old payment links:** a payment link created just before a deadline could be paid just after it. This is rare and acceptable for now; revisit if it happens.
- **Direct Lambda URL access:** *Done 2026-12-11.* CloudFront adds an `x-origin-verify` header to every API request, and the API refuses requests without it (403), so the Function URL can't be called directly and rate limiting can trust the visitor's IP address.
  - The value is random, stored in SSM as `/cocoa-sugar-bakery/<stage>/origin-verify` (a plain String, because CloudFront reads it at deploy time). It's not in the code or `cdk.out`.
  - `ORIGIN_CHECK` in `infra/lib/site-stack.ts` turns the check on per stage. Local development runs with it off.
  - To change the value: set it to `off` and deploy, put a new value in SSM, deploy again (CloudFront picks up the new value), wait for the distribution to show Deployed, then set it back to `on` and deploy. Requiring the header before CloudFront sends it everywhere would break the site for a few minutes.
- **Product pages render in the browser:** search engines see slightly less than with server rendering. This is acceptable for now; revisit only if search traffic matters.
