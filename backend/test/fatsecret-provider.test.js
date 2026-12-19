/** @file Exercises FatSecret OAuth, barcode resolution and nutrition snapshots with synthetic upstream replies. */

const test = require('node:test');
const assert = require('node:assert/strict');
const FatSecretProvider = require('../src/services/foodData/fatSecretProvider').default;

/** Keep the real provider and its per-instance token cache while replacing all network I/O. */
function stubProvider(t, respond) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const params = new URL(url).searchParams;
    const method = params.get('method') ?? 'token';
    calls.push({ method, params, authorization: init.headers.Authorization });
    if (method === 'token') return Response.json({ access_token: 'test-token', scope: 'basic barcode' });
    return Response.json(respond(method, params));
  });
  return { provider: new FatSecretProvider('client', 'secret'), calls };
}

test('barcode lookup preserves the GTIN and scales a serving into both nutrition snapshots', async (t) => {
  const { provider, calls } = stubProvider(t, method => {
    if (method === 'food.find_id_for_barcode.v2') return { food_id: { value: 42 } };
    return { food: {
      food_id: '42', food_name: 'Oats', brand_name: 'Example',
      servings: { serving: {
        serving_description: '1 packet', measurement_description: 'packet', number_of_units: '1',
        metric_serving_amount: '40', metric_serving_unit: 'g',
        calories: '160', protein: '4', fat: '2', carbohydrate: '30'
      } }
    } };
  });
  const { items } = await provider.searchFoods({ barcode: ' 123456789012 ', quantityInGrams: 60 });
  assert.deepEqual(calls.map(call => call.method), ['token', 'food.find_id_for_barcode.v2', 'food.get']);
  assert.equal(calls[1].params.get('barcode'), '0123456789012');
  assert.equal(calls[2].params.get('food_id'), '42');
  assert.equal(calls[2].authorization, 'Bearer test-token');
  assert.deepEqual(items, [{
    id: '42', source: 'fatsecret', description: 'Oats', brand: 'Example', barcode: '0123456789012',
    availableMeasures: [
      { label: '1 packet', unit: 'packet', quantity: 1, gramWeight: 40 },
      { label: 'per 100g', gramWeight: 100 }
    ],
    nutrientsPer100g: { calories: 400, protein: 10, fat: 5, carbs: 75 },
    nutrientsForRequest: { grams: 60, nutrients: { calories: 240, protein: 6, fat: 3, carbs: 45 } }
  }]);
});

test('concurrent text searches share a token and retain summary nutrition when detail lookup fails', async (t) => {
  const { provider, calls } = stubProvider(t, (method, params) => {
    if (method === 'food.get') return { error: { code: 500, message: 'unavailable' } };
    if (params.get('page_number') === '2') return { foods: {} };
    return { foods: { food: {
      food_id: '7', food_name: 'Bread', food_description: 'Per 50 g - Calories: 120 kcal | Protein: 3 g'
    } } };
  });
  const [page, empty] = await Promise.all([2, 3].map(number =>
    provider.searchFoods({ query: ' Bread ', page: number, pageSize: 100 })
  ));
  assert.equal(calls.filter(call => call.method === 'token').length, 1);
  const searches = calls.filter(call => call.method === 'foods.search');
  assert.deepEqual(searches.map(call => call.params.get('page_number')).sort(), ['1', '2']);
  assert.equal(searches[0].params.get('max_results'), '50');
  assert.equal(searches[0].params.get('search_expression'), 'Bread');
  assert.equal(page.items[0].nutrientsPer100g.calories, 240);
  assert.equal(page.items[0].nutrientsPer100g.protein, 6);
  assert.deepEqual(empty.items, []);
});

test('a missing product keeps barcode support, while a missing scope disables further lookups', async (t) => {
  const codes = [211, 14];
  const { provider, calls } = stubProvider(t, method => {
    if (method === 'foods.search') return { foods: {} };
    return { error: { code: codes.shift() } };
  });
  const warning = t.mock.method(console, 'warn', () => {});
  const request = { barcode: '0123456789012' };
  assert.deepEqual(await provider.searchFoods(request), { items: [] });
  assert.equal(provider.supportsBarcodeLookup, true);
  await provider.searchFoods(request);
  assert.equal(provider.supportsBarcodeLookup, false);
  await provider.searchFoods(request);
  assert.equal(calls.filter(call => call.method === 'food.find_id_for_barcode.v2').length, 2);
  assert.equal(warning.mock.callCount(), 1);
});
