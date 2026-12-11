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

Secrets (the Square tokens and the admin password hash) are never committed. They live in AWS SSM Parameter Store; see PLAN.md.
