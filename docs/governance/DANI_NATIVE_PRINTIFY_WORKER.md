# Native merchandise Printify inspection

The destination for new merchandise is the native DANI shop. PayPal owns payment capture. Printify owns physical production and shipment facts. Authorized private download delivery uses the existing native commerce review and release controls. Historical commerce references retain their original channel and IDs.

## Enable the readback

1. Use the existing DANI Vercel project `admiring-star-8zkzvl-dhnz`. Reuse its sensitive server-side `PRINTIFY_API_TOKEN` binding in the approved runtime. Owner HQ → Merchandise → Verify Printify connection reads the shops when `PRINTIFY_STORE_ID` is unset. Verify the identity and sales channel with the owner. Set `PRINTIFY_STORE_ID` to the confirmed numeric ID in the same server environment. Existing shop channel links are historical evidence.
2. The minimum scopes for shop and catalog inspection are `shops.read` and `catalog.read`. Add `products.read` for shop inventory, actual product variant costs, product availability and mockups. Add `orders.read` only for tracking and reconciliation. The catalog provider list uses the blueprint-specific catalog resource. The standalone providers endpoint has its own `print_providers.read` scope.
3. An absent, expired, or insufficiently scoped token requires owner action. In Printify, open My Profile → Connections → Personal Access Tokens. Generate a token only after checking the existing binding. Enter it directly into the sensitive Vercel environment field. Track its expiry in the existing integration record. Printify personal access tokens expire after one year. Recheck the approved runtime after redeployment and confirm shop and inventory readback before enabling worker access.
4. Future draft creation requires `uploads.write` and `products.write`, with `uploads.read` when verifying existing uploads. The read adapter does not use write scopes. Publication, samples, orders, secret changes and destructive operations require their existing approval and execution boundaries. Keep shop/webhook administration and order writes outside routine merchandise development.

## Worker handoff

Use the existing Governor execution routing, Supabase merchandise candidates and approved worker claim mechanism. Reserve the stable candidate key through existing durable Supabase authority before external creation. A timeout after upload or creation requires reconciliation by receipt or a stored remote identity before retry. Collect authenticated provider, variant, print area and country-specific shipping evidence and verify design-specific placement. Catalog discovery cannot prove actual production cost. Retrieve supplier-generated mockups after the draft has a durable Printify ID.

The current change implements read-only provider calls, the Owner HQ overview and a stable draft planning key. Source basis is the official [Printify API Reference](https://developers.printify.com/). Live authentication, a qualified Governor claim, authorized draft mutations, native draft writeback and financial release remain independent acceptance checks. Apply the existing Gate D, PayPal pilot and December preview-only checkpoint.
