# Cocoa Sugar Bakery website

Custom website for Cocoa Sugar Bakery. Products, checkout and payments come from Square. See [PLAN.md](PLAN.md) for the full plan.

## Layout

| Folder | What it is |
|---|---|
| `web/` | Frontend: Vite + React + TypeScript + Tailwind, React Router |
| `api/` | Backend: Hono on AWS Lambda, served under `/api` |
| `infra/` | AWS CDK app: S3 + CloudFront + Lambda |

## Local development

```powershell
npm install
npm run dev:api   # API on http://localhost:8787
npm run dev:web   # site on http://localhost:5173 (sends /api calls to the API)
```

## Checks

```powershell
npm run build     # builds web, typechecks api and infra
npm test          # API tests
```

## Deploy

Uses the AWS CLI profile `cocoa` (IAM user `cocoa-sugar-deploy`, region `us-east-1`).

```powershell
npm run diff:dev     # show what would change
npm run deploy:dev   # build and deploy the dev stack
```

## Secrets and test data

Secrets (the Square tokens and the admin password hash) are never committed. They live in AWS SSM Parameter Store as `/cocoa-sugar-bakery/<stage>/<name>`.

```powershell
npm run secret:set -- dev square-access-token   # prompts for the value; nothing shows on screen
npm run seed:sandbox                             # adds test locations and products to the Square sandbox (safe to re-run)
npm run admin:password -- dev                    # sets the /admin password (typed twice, hidden; only a hash is stored)
```

Changing the admin password signs out every admin session. The site picks it up within about 5 minutes.

`dev` uses the Square **sandbox**; only `prod` uses the real store. The local API (`npm run dev:api`) uses the `cocoa` profile to read the dev token.
