const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const OUT_DIR = process.argv[2] || path.join(__dirname, '..', 'dist-pages');
const BASE_URL = (process.env.PAGES_BASE_URL || 'https://zakriaalmsgri.github.io/Ziko').replace(
  /\/+$/,
  ''
);

const tempDb = path.join(os.tmpdir(), `topphone-static-build-${Date.now()}.db`);
process.env.DB_PATH = tempDb;

const db = require('../src/db');

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

async function build() {
  await db.init();

  const settingsRows = await db.all('SELECT key, value FROM store_settings');
  const settings = {};
  for (const r of settingsRows) {
    if (r.key !== 'session_secret') settings[r.key] = r.value;
  }

  const categories = await db.all('SELECT * FROM categories ORDER BY sort_order ASC, id ASC');
  const services = await db.all('SELECT * FROM services WHERE active = 1 ORDER BY id ASC');
  const rawProducts = await db.all(
    `SELECT p.*, c.slug AS category_slug, c.name_ar AS category_name
     FROM products p JOIN categories c ON p.category_id = c.id
     WHERE p.active = 1 ORDER BY p.featured DESC, p.id DESC`
  );
  const products = rawProducts.map((p) => ({
    ...p,
    image_url: `.${p.image_url}`,
  }));
  const brands = [...new Set(products.map((p) => p.brand))].sort();
  const promoCodes = await db.all('SELECT * FROM promo_codes WHERE active = 1');
  const sampleOrders = await db.all('SELECT * FROM orders ORDER BY id ASC LIMIT 2');
  for (const o of sampleOrders) {
    o.items = await db.all('SELECT * FROM order_items WHERE order_id = ?', [o.id]);
  }
  const sampleBookings = await db.all('SELECT * FROM service_bookings ORDER BY id ASC LIMIT 2');

  const snapshot = {
    settings,
    categories,
    services,
    brands,
    products,
    promo_codes: promoCodes,
    sample_orders: sampleOrders,
    sample_bookings: sampleBookings,
  };

  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  copyDir(path.join(__dirname, '..', 'public'), OUT_DIR);
  fs.rmSync(path.join(OUT_DIR, 'admin.html'), { force: true });
  fs.rmSync(path.join(OUT_DIR, 'css', 'admin.css'), { force: true });
  fs.rmSync(path.join(OUT_DIR, 'js', 'admin.js'), { force: true });

  let html = fs.readFileSync(path.join(OUT_DIR, 'index.html'), 'utf8');
  const title = `${settings.store_name || 'توب فون'} | جوالات • إكسسوارات • صيانة • برمجة في ذمار`;
  const description = `${settings.store_name || 'توب فون'} في ${settings.address}: بيع أحدث الهواتف الذكية الجديدة والمستعملة المضمونة، الإكسسوارات الأصلية، وصيانة وبرمجة الجوالات باحترافية. للتواصل: ${settings.phone}`;

  const schema = {
    '@context': 'https://schema.org',
    '@type': 'MobilePhoneStore',
    name: settings.store_name || 'توب فون',
    alternateName: 'Top Phone',
    description,
    url: `${BASE_URL}/`,
    telephone: `+967${settings.phone || '776555159'}`,
    address: {
      '@type': 'PostalAddress',
      streetAddress: settings.address,
      addressLocality: 'ذمار',
      addressCountry: 'YE',
    },
    image: `${BASE_URL}/images/hero-devices.svg`,
  };

  const seoMeta = `
    <meta name="description" content="${description}">
    <meta name="keywords" content="توب فون, Top Phone, جوالات ذمار, صيانة جوالات ذمار, برمجة هواتف, إكسسوارات, 776555159">
    <meta name="robots" content="index, follow">
    <link rel="canonical" href="${BASE_URL}/">
    <meta property="og:type" content="website">
    <meta property="og:locale" content="ar_YE">
    <meta property="og:title" content="${title}">
    <meta property="og:description" content="${description}">
    <meta property="og:url" content="${BASE_URL}/">
    <meta property="og:image" content="${BASE_URL}/images/hero-devices.svg">
  `;

  const snapshotScript = `<script>window.__STATIC_STORE_DATA__ = ${JSON.stringify(snapshot).replace(/</g, '\\u003c')};</script>`;

  html = html
    .replace('<!--SEO_TITLE-->', `<title>${title}</title>`)
    .replace('<!--SEO_META-->', seoMeta)
    .replace('<!--SEO_JSONLD-->', `<script type="application/ld+json">${JSON.stringify(schema).replace(/</g, '\\u003c')}</script>`)
    .replace('<!--GOOGLE_TAGS-->', '')
    .replace('<!--INITIAL_PRODUCT-->', snapshotScript)
    .replace(/href="\/images\//g, 'href="./images/')
    .replace(/src="\/images\//g, 'src="./images/')
    .replace('href="/css/style.css"', 'href="./css/style.css"')
    .replace('src="/js/app.js"', 'src="./js/app.js"')
    .replace('href="/sitemap.xml"', 'href="./sitemap.xml"')
    .replace('<a href="/admin">لوحة الإدارة</a>', '')
    .replace('href="/" class="brand"', 'href="./" class="brand"');

  fs.writeFileSync(path.join(OUT_DIR, 'index.html'), html, 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, '404.html'), html, 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, '.nojekyll'), '', 'utf8');

  const today = new Date().toISOString().split('T')[0];
  fs.writeFileSync(
    path.join(OUT_DIR, 'robots.txt'),
    `User-agent: *\nAllow: /\n\nSitemap: ${BASE_URL}/sitemap.xml\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(OUT_DIR, 'sitemap.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${BASE_URL}/</loc><lastmod>${today}</lastmod><changefreq>daily</changefreq><priority>1.0</priority></url>\n</urlset>\n`,
    'utf8'
  );

  fs.unlinkSync(tempDb);
  console.log(`Static GitHub Pages build ready in ${OUT_DIR}`);
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
