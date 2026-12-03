import { createPrintifyNativeCatalog } from '../scripts/printifyNativeCatalog.mjs';

export async function getMerchandiseOverview(context, { verifyPrintify = false, makeCatalog = createPrintifyNativeCatalog, shopId = process.env.PRINTIFY_STORE_ID } = {}) {
  if (context?.isStaff !== true || context.role !== 'owner') {
    throw Object.assign(new Error('Owner merchandise access required.'), { status: 403 });
  }

  const { data, error } = await context.supabase.from('dd_merch_product_candidates')
    .select('id,title,canonical_sku,verification_state,approval_state,publication_state,asset_refs')
    .order('updated_at', { ascending: false }).order('id').limit(51);
  if (error) throw new Error('Merchandise candidates unavailable.');

  const candidates = (data ?? []).slice(0, 50).map(({ asset_refs, ...candidate }) => ({
    ...candidate,
    assetCount: Array.isArray(asset_refs) ? asset_refs.length : 0,
  }));
  let supplier = { state: 'NOT_CHECKED' };
  if (verifyPrintify) {
    try {
      const catalog = makeCatalog({ shopId });
      const checkedAt = new Date().toISOString();
      if (shopId) {
        const shop = await catalog.verifyShop();
        const firstPage = await catalog.listProducts();
        if (!Array.isArray(firstPage?.data)) throw new Error('PRINTIFY_INVENTORY_RESPONSE_INVALID');
        supplier = { state: 'AUTHENTICATED_READ', shop, checkedAt, productsOnFirstPage: firstPage.data.length };
      } else {
        const shops = await catalog.listShops();
        if (!Array.isArray(shops)) throw new Error('PRINTIFY_SHOPS_RESPONSE_INVALID');
        supplier = {
          state: 'SHOP_BINDING_REQUIRED', checkedAt,
          shops: shops.map(({ id, title, sales_channel: salesChannel }) => ({ id, title, salesChannel })),
        };
      }
    } catch (failure) {
      const reason = failure?.message;
      supplier = {
        state: 'UNVERIFIED',
        reason: typeof reason === 'string' && /^PRINTIFY_(TOKEN_MISSING|SHOP_BINDING_UNVERIFIED|SHOPS_RESPONSE_INVALID|INVENTORY_RESPONSE_INVALID|HTTP_[1-5][0-9][0-9]|TRANSPORT_FAILURE|INVALID_JSON)$/.test(reason)
          ? reason
          : 'PRINTIFY_CONFIGURATION_UNVERIFIED',
      };
    }
  }
  return { candidates, hasMoreCandidates: (data?.length ?? 0) > candidates.length, supplier };
}
