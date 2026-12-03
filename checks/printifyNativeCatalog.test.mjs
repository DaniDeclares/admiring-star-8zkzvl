import assert from 'node:assert/strict';
import test from 'node:test';
import { buildNativeMerchandiseCandidate, createPrintifyNativeCatalog } from '../scripts/printifyNativeCatalog.mjs';

test('shop discovery verifies the configured binding without guessing another shop', async () => {
  const fetcher = async (url, options) => {
    assert.equal(url, 'https://api.printify.com/v1/shops.json');
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    return Response.json([{ id: 7, title: 'Example store', sales_channel: 'api' }]);
  };
  assert.deepEqual(await createPrintifyNativeCatalog({ token: 'fixture', shopId: 7, fetcher }).verifyShop(), {
    id: '7', title: 'Example store', salesChannel: 'api',
  });
  await assert.rejects(createPrintifyNativeCatalog({ token: 'fixture', shopId: 8, fetcher }).verifyShop(), /BINDING_UNVERIFIED/);
});

test('only generated supplier images qualify as generated and invalid identifier paths fail early', async () => {
  const api = createPrintifyNativeCatalog({
    token: 'fixture', shopId: 7, fetcher: async url => {
      assert.match(url, /\/products\/example\/mockup-selection\.json$/);
      return Response.json([{ type: 'GENERATED', src: 'https://images.printify.com/mockup/example' }, { type: 'UPLOADED', src: 'https://example.com/mockup' }]);
    },
  });
  assert.equal((await api.getGeneratedMockups('example')).length, 1);
  assert.throws(() => api.getProduct('a/../../orders'), /INVALID_PRINTIFY_OBJECT_ID/);
});

test('runtime authorization failure is returned without credentials or supplier response bodies', async () => {
  const api = createPrintifyNativeCatalog({
    token: 'fixture', fetcher: async () => new Response('arbitrary supplier error', { status: 403 }),
  });
  await assert.rejects(api.listShops(), { message: 'PRINTIFY_HTTP_403' });
});

test('one fixture configuration produces stable distinct plans for three compatible designs', () => {
  const template = {
    id: 'mug-fixture', revision: 1, blueprintId: 478, providerId: 11, variants: [22],
    verified: true, designFitVerified: ['ART-A', 'ART-B', 'ART-C'],
  };
  const availableVariants = [{ id: 22 }];
  const designs = ['ART-A', 'ART-B', 'ART-C'].map(id => ({
    id, sha256: 'a'.repeat(64), creativeApproved: true, rightsCleared: true,
  }));
  const plans = designs.map(design => buildNativeMerchandiseCandidate({ design, template, availableVariants }));
  assert.equal(new Set(plans.map(plan => plan.candidateKey)).size, 3);
  assert.ok(plans.every(plan => plan.status === 'DRAFT_PLAN' && plan.paymentRail === 'PAYPAL'));
  assert.deepEqual(buildNativeMerchandiseCandidate({ design: designs[0], template, availableVariants }), plans[0]);
  const hold = buildNativeMerchandiseCandidate({
    design: { ...designs[0], rightsCleared: false }, template, availableVariants: [{ id: 22, is_available: false }],
  });
  assert.deepEqual(hold.blockers, ['ARTWORK_RIGHTS_REQUIRED', 'VARIANT_AVAILABILITY_UNVERIFIED']);
});

test('merchandise overview checks owner authority before reaching data or Printify', async () => {
  const { getMerchandiseOverview } = await import('../api-handlers/_merchandiseOverview.mjs');
  const read = () => assert.fail('unauthorized data or supplier access');
  await assert.rejects(getMerchandiseOverview({ role: 'staff_admin', isStaff: true, supabase: { from: read } }, {
    verifyPrintify: true, makeCatalog: read,
  }), { status: 403 });
});

test('Owner HQ isolates supplier failures from candidate review and strips raw asset references', async () => {
  const { getMerchandiseOverview } = await import('../api-handlers/_merchandiseOverview.mjs');
  const builder = {
    select() { return this; },
    order() { return this; },
    async limit() { return { data: [{ id: 'candidate', asset_refs: ['private-reference'] }] }; },
  };
  const context = { role: 'owner', isStaff: true, supabase: { from: () => builder } };
  const overview = await getMerchandiseOverview(context, { verifyPrintify: true, makeCatalog: () => {
    throw new Error('unexpected supplier detail');
  } });
  assert.deepEqual(overview.candidates, [{ id: 'candidate', assetCount: 1 }]);
  assert.deepEqual(overview.supplier, { state: 'UNVERIFIED', reason: 'PRINTIFY_CONFIGURATION_UNVERIFIED' });
});
