const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tempDbPath = path.join(os.tmpdir(), `topphone-test-${Date.now()}.db`);
process.env.DB_PATH = tempDbPath;

const db = require('../src/db');
const { app } = require('../src/server');

async function runTests() {
  await db.init();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  let adminCookie = '';

  try {
    // 1. Health & Storefront SEO routes
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.db, 'sqlite');

    const homeHtml = await (await fetch(`${baseUrl}/`)).text();
    assert.match(homeHtml, /توب فون/);
    assert.match(homeHtml, /776555159/);
    assert.match(homeHtml, /MobilePhoneStore/);

    const sitemapXml = await (await fetch(`${baseUrl}/sitemap.xml`)).text();
    assert.match(sitemapXml, /<urlset/);
    assert.match(sitemapXml, /\/p\/iphone-15-pro-max-256/);

    const robotsTxt = await (await fetch(`${baseUrl}/robots.txt`)).text();
    assert.match(robotsTxt, /Sitemap: .*\/sitemap\.xml/);

    // 2. Store data & Product filtering
    const storeJson = await (await fetch(`${baseUrl}/api/store`)).json();
    assert.equal(storeJson.settings.phone, '776555159');
    assert.equal(storeJson.categories.length, 4);
    assert.equal(storeJson.services.length, 8);
    assert.equal(storeJson.settings.session_secret, undefined);

    const prodsJson = await (
      await fetch(`${baseUrl}/api/products?category=phones-new`)
    ).json();
    assert.ok(prodsJson.products.length >= 3);

    // 3. Promo validation & Order creation with stock decrement
    const targetProd = prodsJson.products[0];
    const initialStock = targetProd.stock;

    const orderRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_name: 'عميل اختبار',
        customer_phone: '771234567',
        city: 'ذمار',
        address: 'خط رداع',
        delivery_method: 'pickup',
        payment_method: 'store_pickup',
        promo_code: 'TOP10',
        items: [{ product_id: targetProd.id, quantity: 1 }],
        utm_source: 'google',
        utm_campaign: 'test_campaign',
      }),
    });
    assert.equal(orderRes.status, 201);
    const orderJson = await orderRes.json();
    assert.ok(orderJson.order.order_code.startsWith('TP-2026-'));
    assert.equal(orderJson.order.discount_yer, Math.round(targetProd.price_yer * 0.1));

    // Verify stock decremented
    const updatedProd = await (
      await fetch(`${baseUrl}/api/products/${encodeURIComponent(targetProd.slug)}`)
    ).json();
    assert.equal(updatedProd.product.stock, initialStock - 1);

    // 4. Service booking & Tracking
    const bkRes = await fetch(`${baseUrl}/api/service-bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customer_name: 'خالد',
        customer_phone: '779998887',
        device_brand: 'Apple',
        device_model: 'iPhone 14',
        service_type: 'repair',
        service_name: 'تبديل شاشة أصلية (آيفون / سامسونج / شاومي)',
        issue_description: 'كسر في الشاشة الخارجية',
      }),
    });
    assert.equal(bkRes.status, 201);
    const bkJson = await bkRes.json();
    assert.ok(bkJson.booking.ticket_code.startsWith('SRV-2026-'));

    const trackOrder = await fetch(
      `${baseUrl}/api/track?code=${encodeURIComponent(orderJson.order.order_code)}&phone=771234567`
    );
    assert.equal(trackOrder.status, 200);

    const trackTicket = await fetch(
      `${baseUrl}/api/track?code=${encodeURIComponent(bkJson.booking.ticket_code)}&phone=0779998887`
    );
    assert.equal(trackTicket.status, 200);

    // 5. Admin protection & login + settings update
    const unauthAdmin = await fetch(`${baseUrl}/api/admin/overview`);
    assert.equal(unauthAdmin.status, 401);

    const loginRes = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: process.env.ADMIN_PASSWORD || 'TopPhone@2026' }),
    });
    assert.equal(loginRes.status, 200);
    adminCookie = loginRes.headers.get('set-cookie').split(';')[0];

    const overviewRes = await fetch(`${baseUrl}/api/admin/overview`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(overviewRes.status, 200);
    const overviewJson = await overviewRes.json();
    assert.ok(overviewJson.stats.total_orders >= 2);

    const setRes = await fetch(`${baseUrl}/api/admin/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({
        google_site_verification: 'VERIFY-TOKEN-123',
        ga_measurement_id: 'G-TOPPHONE99',
      }),
    });
    assert.equal(setRes.status, 200);

    const homeAfterSeo = await (await fetch(`${baseUrl}/`)).text();
    assert.match(homeAfterSeo, /VERIFY-TOKEN-123/);
    assert.match(homeAfterSeo, /G-TOPPHONE99/);

    console.log('All Top Phone API, DB, Order, Booking, Admin, and SEO tests passed!');
  } finally {
    server.close();
    try {
      fs.unlinkSync(tempDbPath);
    } catch {
      // ignore cleanup errors
    }
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
