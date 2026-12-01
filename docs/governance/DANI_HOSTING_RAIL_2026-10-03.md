# DANI hosting rail: Vercel Hobby (2026-10-03; current single-rail policy)

**Owner decision (Dani, 2026-10-03):** Vercel Hobby is DANI DECLARES' sole application hosting rail. No alternate hosting provider, functions runtime, deployment workflow, configuration, or adapter is maintained in this repository.

| | |
|---|---|
| Production rail | Vercel Hobby, team danideclares |
| Project | admiring-star-8zkzvl-dhnz |
| Production branch | main, deployed by Vercel Git integration |
| Domains | danideclares.com and www.danideclares.com (www redirects to apex in vercel.json) |
| API architecture | vercel.json rewrites /api/:path* to the single api/router.js function; shared handler modules live in api-handlers/ |
| Terms | Vercel Hobby is for non-commercial use. This is a temporary rail until DANI can fund an appropriate paid hosting plan. Confirm current Vercel plan terms before relying on Hobby for commercial operation. |

## Release path

1. Changes are proposed through a pull request to main.
2. Required CI and the DANI quality loop must pass on the exact pull-request head.
3. Review and merge follow repository governance. A merge to main triggers Vercel's Git-integrated Production deployment.
4. Verify that the Vercel deployment references the expected merge commit, then perform the approved public smoke and runtime proof.
5. A successful build or merge alone is not Production runtime proof.

## Function and routing constraints

- Keep the Vercel API surface within the Hobby limit enforced by src/lib/vercelHobbyRail.test.js.
- Keep shared API implementation in api-handlers/; route through api/router.js.
- Preserve the /api/:path* rewrite ordering before the SPA catch-all in vercel.json.
- Existing public aliases are declared in api/router.js and covered by the Vercel rail regression test.
- Do not reintroduce a second hosting provider's adapter tree, deploy configuration, or workflow as a fallback. Historical evidence belongs in dated records, not executable hosting paths.

## Configuration and secrets

- Vercel project environment variables are the deployment configuration authority. Read names and presence only when needed; never copy secret values into source control, chat, or documentation.
- SUPABASE_URL and REACT_APP_SUPABASE_URL must target the authorized Production Supabase project, never Tester.
- STRIPE_WEBHOOK_SECRET must match the signing secret for the Stripe webhook endpoint configured for the production API.
- Confirm required feature-specific variables through the owning deployment configuration before release. Do not ask the owner to paste secrets into chat when a secure entry point is available.
- A missing optional integration variable is not permission to weaken a runtime guard or silently substitute another environment.

## Boundaries

- This repository cleanup removes obsolete alternate-hosting workflows, config, adapters, and tests. It does not change shared api-handlers/ business logic except removal of an obsolete preview-only debug branch.
- It does not change database schemas, migrations, Production data, environment variables, DNS, deployment settings, or ENFORCE behavior.
- Historical migration records are immutable in this cleanup and remain untouched.