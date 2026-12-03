// Server-side inspection for the native merchandise rail.
const API = 'https://api.printify.com/v1';

function numericId(value) {
  if (!/^[1-9][0-9]{0,14}$/.test(String(value))) throw new Error('INVALID_PRINTIFY_NUMERIC_ID');
  return String(value);
}

function objectId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(value)) {
    throw new Error('INVALID_PRINTIFY_OBJECT_ID');
  }
  return value;
}

export function createPrintifyNativeCatalog({
  token = process.env.PRINTIFY_API_TOKEN,
  shopId = process.env.PRINTIFY_STORE_ID,
  fetcher = fetch,
} = {}) {
  if (!token?.trim()) throw new Error('PRINTIFY_TOKEN_MISSING');

  async function get(path) {
    let response;
    try {
      response = await fetcher(API + path, {
        method: 'GET',
        redirect: 'error',
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/json', 'User-Agent': 'DANI-Merchandise' },
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw new Error('PRINTIFY_TRANSPORT_FAILURE');
    }
    if (!response.ok) throw new Error('PRINTIFY_HTTP_' + response.status);
    try {
      return await response.json();
    } catch {
      throw new Error('PRINTIFY_INVALID_JSON');
    }
  }

  const shop = () => '/shops/' + numericId(shopId);
  const products = () => shop() + '/products';
  const product = id => products() + '/' + objectId(id);
  const blueprint = id => '/catalog/blueprints/' + numericId(id);
  const provider = (bp, supplier) => blueprint(bp) + '/print_providers/' + numericId(supplier);
  const page = (resource, number) => get(resource + '.json?page=' + numericId(number));

  return Object.freeze({
    listShops: () => get('/shops.json'),
    verifyShop: async () => {
      const shops = await get('/shops.json');
      if (!Array.isArray(shops)) throw new Error('PRINTIFY_SHOPS_RESPONSE_INVALID');
      const match = shops.find(entry => String(entry.id) === numericId(shopId));
      if (!match?.title || !match?.sales_channel) throw new Error('PRINTIFY_SHOP_BINDING_UNVERIFIED');
      return { id: String(match.id), title: match.title, salesChannel: match.sales_channel };
    },
    listBlueprints: () => get('/catalog/blueprints.json'),
    getBlueprint: id => get(blueprint(id) + '.json'),
    listProviders: id => get(blueprint(id) + '/print_providers.json'),
    getVariants: (bp, supplier, { includeOutOfStock = false } = {}) =>
      get(provider(bp, supplier) + '/variants.json?show-out-of-stock=' + (includeOutOfStock ? '1' : '0')),
    getShipping: (bp, supplier) => get(provider(bp, supplier) + '/shipping.json'),
    listProducts: (number = 1) => page(products(), number),
    getProduct: id => get(product(id) + '.json'),
    getGeneratedMockups: async id => {
      const result = await get(product(id) + '/mockup-selection.json');
      if (!Array.isArray(result)) throw new Error('PRINTIFY_MOCKUP_RESPONSE_INVALID');
      return result.filter(mockup => mockup.type === 'GENERATED' && Boolean(mockup.src));
    },
    getOrder: id => get(shop() + '/orders/' + objectId(id) + '.json'),
  });
}

export function buildNativeMerchandiseCandidate({ design, template, availableVariants }) {
  if (!design?.id || !/^[a-f0-9]{64}$/.test(design.sha256 ?? '')) throw new Error('INVALID_DESIGN_ID_OR_HASH');
  if (!template?.id || !Number.isSafeInteger(template.revision) || template.revision < 1) throw new Error('INVALID_TEMPLATE_REVISION');
  const blueprint = numericId(template.blueprintId);
  const provider = numericId(template.providerId);
  const variantIds = template.variants?.map(numericId) ?? [];
  if (!variantIds.length || new Set(variantIds).size !== variantIds.length) throw new Error('INVALID_TEMPLATE_VARIANTS');
  const blockers = [];
  if (design.creativeApproved !== true) blockers.push('CREATIVE_APPROVAL_REQUIRED');
  if (design.rightsCleared !== true) blockers.push('ARTWORK_RIGHTS_REQUIRED');
  if (template.verified !== true) blockers.push('AUTHENTICATED_TEMPLATE_VERIFICATION_REQUIRED');
  if (!variantIds.every(id => availableVariants?.some(v => String(v.id) === id && v.is_available !== false))) {
    blockers.push('VARIANT_AVAILABILITY_UNVERIFIED');
  }
  if (!template.designFitVerified?.includes(design.id)) blockers.push('DESIGN_PRINT_AREA_PROOF_REQUIRED');

  return {
    candidateKey: ['printify-native', design.id, blueprint, provider, template.id, template.revision]
      .map(part => encodeURIComponent(String(part))).join(':'),
    designId: design.id,
    assetSha256: design.sha256,
    templateId: template.id,
    templateRevision: template.revision,
    blueprintId: Number(blueprint),
    providerId: Number(provider),
    variantIds: variantIds.map(Number),
    destination: 'NATIVE_DANI_SHOP',
    paymentRail: 'PAYPAL',
    status: blockers.length ? 'HELD' : 'DRAFT_PLAN',
    blockers,
  };
}
