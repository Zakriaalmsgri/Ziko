const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const db = require('./db');
const { hashPassword, verifyPassword, signToken, verifyToken, parseCookies } = require('./auth');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

app.set('trust proxy', true);
app.use(express.json({ limit: '1mb' }));

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonLd(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c');
}

function normalizePhone(phone = '') {
  let digits = String(phone).replace(/\D+/g, '');
  if (digits.startsWith('00967')) digits = digits.slice(5);
  else if (digits.startsWith('967') && digits.length > 9) digits = digits.slice(3);
  if (digits.startsWith('0') && digits.length === 10) digits = digits.slice(1);
  return digits;
}

function makeSlug(text = '') {
  const cleaned = String(text)
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  const suffix = crypto.randomBytes(2).toString('hex');
  return cleaned ? `${cleaned}-${suffix}` : `item-${Date.now()}-${suffix}`;
}

async function getSettingsMap() {
  const rows = await db.all('SELECT key, value FROM store_settings');
  const map = {};
  for (const r of rows) map[r.key] = r.value;
  return map;
}

async function getPublicSettings() {
  const map = await getSettingsMap();
  delete map.session_secret;
  return map;
}

function buildOrigin(req) {
  const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
  const host = req.get('x-forwarded-host') || req.get('host') || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

async function renderStorefrontHtml(req, product = null) {
  const templatePath = path.join(PUBLIC_DIR, 'index.html');
  let html = fs.readFileSync(templatePath, 'utf8');
  const settings = await getPublicSettings();
  const origin = buildOrigin(req);

  const storeName = settings.store_name || 'توب فون';
  const baseTitle = `${storeName} | جوالات • إكسسوارات • صيانة • برمجة في ذمار`;
  const title = product ? `${product.name_ar} | ${storeName}` : baseTitle;
  const description = product
    ? `${product.name_ar} — ${product.description_ar || ''} السعر: ${Number(product.price_yer).toLocaleString('en-US')} ${settings.currency || 'ر.ي'}. متوفر في ${storeName}، ${settings.address}.`.trim()
    : `${storeName} في ${settings.address || 'ذمار - خط رداع - مدخل بيت المحافظ'}: بيع أحدث الهواتف الذكية الجديدة والمستعملة المضمونة، الإكسسوارات الأصلية، وصيانة وبرمجة الجوالات باحترافية. للتواصل: ${settings.phone || '776555159'}.`;

  const canonicalUrl = product ? `${origin}/p/${encodeURIComponent(product.slug)}` : `${origin}/`;
  const imageUrl = product
    ? `${origin}${product.image_url || '/images/iphone-pro.svg'}`
    : `${origin}/images/hero-devices.svg`;

  const verificationMeta = settings.google_site_verification
    ? `<meta name="google-site-verification" content="${escapeHtml(settings.google_site_verification)}">`
    : '';

  const seoMeta = `
    <meta name="description" content="${escapeHtml(description)}">
    <meta name="keywords" content="توب فون, Top Phone, جوالات ذمار, هواتف اليمن, صيانة جوالات ذمار, برمجة هواتف, إكسسوارات جوالات, آيفون ذمار, سامسونج اليمن">
    <meta name="robots" content="index, follow">
    <link rel="canonical" href="${escapeHtml(canonicalUrl)}">
    ${verificationMeta}
    <meta property="og:type" content="${product ? 'product' : 'website'}">
    <meta property="og:locale" content="ar_YE">
    <meta property="og:site_name" content="${escapeHtml(storeName)}">
    <meta property="og:title" content="${escapeHtml(title)}">
    <meta property="og:description" content="${escapeHtml(description)}">
    <meta property="og:url" content="${escapeHtml(canonicalUrl)}">
    <meta property="og:image" content="${escapeHtml(imageUrl)}">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${escapeHtml(title)}">
    <meta name="twitter:description" content="${escapeHtml(description)}">
    <meta name="twitter:image" content="${escapeHtml(imageUrl)}">
  `;

  const storeSchema = {
    '@context': 'https://schema.org',
    '@type': 'MobilePhoneStore',
    name: storeName,
    alternateName: settings.store_name_en || 'Top Phone',
    description,
    url: origin,
    telephone: `+967${normalizePhone(settings.phone || '776555159')}`,
    address: {
      '@type': 'PostalAddress',
      streetAddress: settings.address || 'ذمار - خط رداع - مدخل بيت المحافظ',
      addressLocality: settings.city || 'ذمار',
      addressCountry: 'YE',
    },
    areaServed: ['ذمار', 'صنعاء', 'اليمن'],
    priceRange: '$$',
    image: `${origin}/images/hero-devices.svg`,
  };

  let jsonLdTags = `<script type="application/ld+json">${safeJsonLd(storeSchema)}</script>`;
  if (product) {
    const productSchema = {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: product.name_ar,
      image: `${origin}${product.image_url}`,
      description: product.description_ar || description,
      brand: { '@type': 'Brand', name: product.brand || storeName },
      sku: product.slug,
      itemCondition:
        product.condition === 'used'
          ? 'https://schema.org/UsedCondition'
          : 'https://schema.org/NewCondition',
      offers: {
        '@type': 'Offer',
        url: canonicalUrl,
        priceCurrency: 'YER',
        price: Number(product.price_yer),
        availability:
          Number(product.stock) > 0
            ? 'https://schema.org/InStock'
            : 'https://schema.org/OutOfStock',
        seller: { '@type': 'Organization', name: storeName },
      },
    };
    jsonLdTags += `\n<script type="application/ld+json">${safeJsonLd(productSchema)}</script>`;
  }

  let googleTags = '';
  const gaId = (settings.ga_measurement_id || '').trim();
  const adsId = (settings.google_ads_id || '').trim();
  const primaryTagId = gaId || adsId;
  if (primaryTagId && /^[A-Z0-9-]+$/i.test(primaryTagId)) {
    const configLines = [];
    if (gaId && /^[A-Z0-9-]+$/i.test(gaId)) configLines.push(`gtag('config', '${gaId}');`);
    if (adsId && /^[A-Z0-9-]+$/i.test(adsId)) configLines.push(`gtag('config', '${adsId}');`);
    googleTags = `
      <script async src="https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(primaryTagId)}"></script>
      <script>
        window.dataLayer = window.dataLayer || [];
        function gtag(){dataLayer.push(arguments);}
        gtag('js', new Date());
        ${configLines.join('\n        ')}
        window.__TOPPHONE_ADS__ = ${safeJsonLd({
          adsId,
          conversionLabel: settings.google_ads_conversion_label || '',
        })};
      </script>
    `;
  }

  html = html
    .replace('<!--SEO_TITLE-->', `<title>${escapeHtml(title)}</title>`)
    .replace('<!--SEO_META-->', seoMeta)
    .replace('<!--SEO_JSONLD-->', jsonLdTags)
    .replace('<!--GOOGLE_TAGS-->', googleTags)
    .replace(
      '<!--INITIAL_PRODUCT-->',
      product ? `<script>window.__INITIAL_PRODUCT_SLUG__ = ${safeJsonLd(product.slug)};</script>` : ''
    );

  return html;
}

async function requireAdmin(req, res, next) {
  try {
    const settings = await getSettingsMap();
    const cookies = parseCookies(req.headers.cookie || '');
    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const token = cookies.tp_admin_session || bearer;
    const payload = verifyToken(token, settings.session_secret);
    if (!payload || !payload.adminId) {
      return res.status(401).json({ error: 'غير مصرح — يرجى تسجيل الدخول كمدير' });
    }
    req.admin = payload;
    next();
  } catch (err) {
    res.status(500).json({ error: 'خطأ في التحقق من الجلسة' });
  }
}

// SEO Routes
app.get('/robots.txt', (req, res) => {
  const origin = buildOrigin(req);
  res.type('text/plain; charset=utf-8').send(
    `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\n\nSitemap: ${origin}/sitemap.xml\n`
  );
});

app.get('/sitemap.xml', async (req, res) => {
  try {
    const origin = buildOrigin(req);
    const products = await db.all(
      'SELECT slug, created_at FROM products WHERE active = 1 ORDER BY id DESC'
    );
    const now = new Date().toISOString().split('T')[0];
    const urls = [
      `<url><loc>${escapeHtml(origin)}/</loc><lastmod>${now}</lastmod><changefreq>daily</changefreq><priority>1.0</priority></url>`,
    ];
    for (const p of products) {
      urls.push(
        `<url><loc>${escapeHtml(origin)}/p/${encodeURIComponent(p.slug)}</loc><lastmod>${now}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>`
      );
    }
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>`;
    res.type('application/xml; charset=utf-8').send(xml);
  } catch (err) {
    res.status(500).type('text/plain').send('Error generating sitemap');
  }
});

// Page routes
app.get('/', async (req, res) => {
  try {
    const html = await renderStorefrontHtml(req);
    res.type('text/html; charset=utf-8').send(html);
  } catch (err) {
    console.error(err);
    res.status(500).send('Server Error');
  }
});

app.get('/p/:slug', async (req, res) => {
  try {
    const product = await db.get(
      'SELECT * FROM products WHERE slug = ? AND active = 1',
      [req.params.slug]
    );
    if (!product) {
      const html = await renderStorefrontHtml(req);
      return res.status(404).type('text/html; charset=utf-8').send(html);
    }
    const html = await renderStorefrontHtml(req, product);
    res.type('text/html; charset=utf-8').send(html);
  } catch (err) {
    console.error(err);
    res.status(500).send('Server Error');
  }
});

app.get('/admin', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'admin.html'));
});

app.use(express.static(PUBLIC_DIR, { index: false }));

// Public API
app.get('/api/health', async (req, res) => {
  try {
    await db.get('SELECT 1 AS ok');
    res.json({ ok: true, db: db.mode, timestamp: new Date().toISOString() });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/store', async (req, res) => {
  try {
    const settings = await getPublicSettings();
    const categories = await db.all('SELECT * FROM categories ORDER BY sort_order ASC, id ASC');
    const services = await db.all('SELECT * FROM services WHERE active = 1 ORDER BY id ASC');
    const brandsRows = await db.all(
      'SELECT DISTINCT brand FROM products WHERE active = 1 ORDER BY brand ASC'
    );
    res.json({
      settings,
      categories,
      services,
      brands: brandsRows.map((b) => b.brand),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'تعذر تحميل بيانات المتجر' });
  }
});

app.get('/api/products', async (req, res) => {
  try {
    const { category, brand, condition, search, sort, featured } = req.query;
    const where = ['p.active = 1'];
    const params = [];

    if (category && category !== 'all') {
      where.push('c.slug = ?');
      params.push(String(category));
    }
    if (brand && brand !== 'all') {
      where.push('p.brand = ?');
      params.push(String(brand));
    }
    if (condition && condition !== 'all') {
      where.push('p.condition = ?');
      params.push(String(condition));
    }
    if (featured === '1' || featured === 'true') {
      where.push('p.featured = 1');
    }
    if (search && String(search).trim()) {
      const q = `%${String(search).trim()}%`;
      where.push('(p.name_ar LIKE ? OR p.brand LIKE ? OR p.description_ar LIKE ? OR p.storage LIKE ?)');
      params.push(q, q, q, q);
    }

    let orderBy = 'p.featured DESC, p.id DESC';
    if (sort === 'price_asc') orderBy = 'p.price_yer ASC';
    else if (sort === 'price_desc') orderBy = 'p.price_yer DESC';
    else if (sort === 'newest') orderBy = 'p.id DESC';

    const sql = `
      SELECT p.*, c.slug AS category_slug, c.name_ar AS category_name
      FROM products p
      JOIN categories c ON p.category_id = c.id
      WHERE ${where.join(' AND ')}
      ORDER BY ${orderBy}
    `;
    const rows = await db.all(sql, params);
    res.json({ products: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'تعذر جلب المنتجات' });
  }
});

app.get('/api/products/:slug', async (req, res) => {
  try {
    const product = await db.get(
      `SELECT p.*, c.slug AS category_slug, c.name_ar AS category_name
       FROM products p JOIN categories c ON p.category_id = c.id
       WHERE p.slug = ? AND p.active = 1`,
      [req.params.slug]
    );
    if (!product) return res.status(404).json({ error: 'المنتج غير موجود' });
    const related = await db.all(
      `SELECT p.*, c.slug AS category_slug, c.name_ar AS category_name
       FROM products p JOIN categories c ON p.category_id = c.id
       WHERE p.active = 1 AND p.category_id = ? AND p.id != ?
       ORDER BY p.featured DESC, p.id DESC LIMIT 3`,
      [product.category_id, product.id]
    );
    res.json({ product, related });
  } catch (err) {
    res.status(500).json({ error: 'تعذر جلب تفاصيل المنتج' });
  }
});

app.post('/api/promo/validate', async (req, res) => {
  try {
    const code = String(req.body.code || '').trim().toUpperCase();
    const subtotal = Number(req.body.subtotal_yer || 0);
    if (!code) return res.status(400).json({ error: 'أدخل كود الخصم' });

    const promo = await db.get(
      'SELECT * FROM promo_codes WHERE UPPER(code) = ? AND active = 1',
      [code]
    );
    if (!promo) return res.status(404).json({ error: 'كود الخصم غير صالح أو منتهي' });
    if (subtotal < Number(promo.min_order_yer)) {
      return res.status(400).json({
        error: `الحد الأدنى لاستخدام الكود هو ${Number(promo.min_order_yer).toLocaleString('en-US')} ر.ي`,
      });
    }

    let discount = 0;
    if (promo.discount_type === 'percent') {
      discount = Math.round((subtotal * Number(promo.discount_value)) / 100);
    } else {
      discount = Math.min(subtotal, Number(promo.discount_value));
    }

    res.json({
      valid: true,
      code: promo.code,
      discount_type: promo.discount_type,
      discount_value: promo.discount_value,
      discount_yer: discount,
    });
  } catch (err) {
    res.status(500).json({ error: 'تعذر التحقق من الكود' });
  }
});

app.post('/api/orders', async (req, res) => {
  try {
    const {
      customer_name,
      customer_phone,
      city = 'ذمار',
      address,
      delivery_method = 'pickup',
      payment_method = 'cash_on_delivery',
      promo_code = '',
      notes = '',
      items = [],
      utm_source = '',
      utm_campaign = '',
    } = req.body || {};

    if (!customer_name || !String(customer_name).trim()) {
      return res.status(400).json({ error: 'يرجى إدخال الاسم الكامل' });
    }
    const cleanPhone = normalizePhone(customer_phone);
    if (!cleanPhone || cleanPhone.length < 7) {
      return res.status(400).json({ error: 'يرجى إدخال رقم هاتف صحيح' });
    }
    if (!address || !String(address).trim()) {
      return res.status(400).json({ error: 'يرجى إدخال العنوان أو موقع الاستلام' });
    }
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'سلة المشتريات فارغة' });
    }

    const result = await db.transaction(async (tx) => {
      let subtotal = 0;
      const verifiedItems = [];

      for (const reqItem of items) {
        const productId = Number(reqItem.product_id);
        const qty = Math.max(1, Math.floor(Number(reqItem.quantity || 1)));
        const product = await tx.get(
          'SELECT * FROM products WHERE id = ? AND active = 1',
          [productId]
        );
        if (!product) {
          throw new Error('أحد المنتجات المختارة غير متاح حالياً');
        }
        if (Number(product.stock) < qty) {
          throw new Error(`الكمية المتوفرة من "${product.name_ar}" هي ${product.stock} فقط`);
        }
        await tx.run('UPDATE products SET stock = stock - ? WHERE id = ?', [qty, product.id]);
        subtotal += Number(product.price_yer) * qty;
        verifiedItems.push({
          product_id: product.id,
          product_name: product.name_ar,
          unit_price_yer: Number(product.price_yer),
          quantity: qty,
        });
      }

      let appliedCode = '';
      let discount = 0;
      const normalizedPromo = String(promo_code || '').trim().toUpperCase();
      if (normalizedPromo) {
        const promo = await tx.get(
          'SELECT * FROM promo_codes WHERE UPPER(code) = ? AND active = 1',
          [normalizedPromo]
        );
        if (promo && subtotal >= Number(promo.min_order_yer)) {
          appliedCode = promo.code;
          discount =
            promo.discount_type === 'percent'
              ? Math.round((subtotal * Number(promo.discount_value)) / 100)
              : Math.min(subtotal, Number(promo.discount_value));
          await tx.run('UPDATE promo_codes SET usage_count = usage_count + 1 WHERE id = ?', [
            promo.id,
          ]);
        }
      }

      const total = Math.max(0, subtotal - discount);
      const tempCode = `TMP-${Date.now()}-${crypto.randomInt(100, 999)}`;

      const orderId = await tx.insert('orders', {
        order_code: tempCode,
        customer_name: String(customer_name).trim(),
        customer_phone: cleanPhone,
        city: String(city || 'ذمار').trim(),
        address: String(address).trim(),
        delivery_method: delivery_method === 'delivery' ? 'delivery' : 'pickup',
        payment_method: String(payment_method || 'cash_on_delivery'),
        promo_code: appliedCode,
        discount_yer: discount,
        subtotal_yer: subtotal,
        total_yer: total,
        status: 'pending',
        notes: String(notes || '').trim(),
        utm_source: String(utm_source || '').slice(0, 80),
        utm_campaign: String(utm_campaign || '').slice(0, 120),
      });

      const orderCode = `TP-2026-${1000 + orderId}`;
      await tx.run('UPDATE orders SET order_code = ? WHERE id = ?', [orderCode, orderId]);

      for (const item of verifiedItems) {
        await tx.insert('order_items', {
          order_id: orderId,
          ...item,
        });
      }

      await tx.insert('analytics_events', {
        event_type: 'order_created',
        page_path: '/checkout',
        utm_source: String(utm_source || '').slice(0, 80),
        utm_medium: '',
        utm_campaign: String(utm_campaign || '').slice(0, 120),
      });

      return {
        id: orderId,
        order_code: orderCode,
        subtotal_yer: subtotal,
        discount_yer: discount,
        total_yer: total,
        items: verifiedItems,
      };
    });

    res.status(201).json({ ok: true, order: result });
  } catch (err) {
    res.status(400).json({ error: err.message || 'تعذر إنشاء الطلب' });
  }
});

app.post('/api/service-bookings', async (req, res) => {
  try {
    const {
      customer_name,
      customer_phone,
      device_brand,
      device_model,
      service_type = 'repair',
      service_name,
      issue_description = '',
      utm_source = '',
      utm_campaign = '',
    } = req.body || {};

    if (!customer_name || !String(customer_name).trim()) {
      return res.status(400).json({ error: 'يرجى إدخال اسم العميل' });
    }
    const cleanPhone = normalizePhone(customer_phone);
    if (!cleanPhone || cleanPhone.length < 7) {
      return res.status(400).json({ error: 'يرجى إدخال رقم هاتف صحيح' });
    }
    if (!device_brand || !device_model || !service_name) {
      return res.status(400).json({ error: 'يرجى تحديد نوع الجهاز والموديل والخدمة المطلوبة' });
    }

    const matchedService = await db.get(
      'SELECT * FROM services WHERE name_ar = ? AND active = 1',
      [String(service_name).trim()]
    );
    const estimatedPrice = matchedService ? Number(matchedService.estimated_price_yer) : 0;

    const booking = await db.transaction(async (tx) => {
      const tempCode = `SRV-TMP-${Date.now()}-${crypto.randomInt(100, 999)}`;
      const bookingId = await tx.insert('service_bookings', {
        ticket_code: tempCode,
        customer_name: String(customer_name).trim(),
        customer_phone: cleanPhone,
        device_brand: String(device_brand).trim(),
        device_model: String(device_model).trim(),
        service_type: service_type === 'software' ? 'software' : 'repair',
        service_name: String(service_name).trim(),
        issue_description: String(issue_description || '').trim(),
        estimated_price_yer: estimatedPrice,
        status: 'received',
        notes: 'تم استلام طلب الحجز — بانتظار إحضار الجهاز أو التواصل من مركز توب فون',
        utm_source: String(utm_source || '').slice(0, 80),
        utm_campaign: String(utm_campaign || '').slice(0, 120),
      });

      const ticketCode = `SRV-2026-${100 + bookingId}`;
      await tx.run('UPDATE service_bookings SET ticket_code = ? WHERE id = ?', [
        ticketCode,
        bookingId,
      ]);

      await tx.insert('analytics_events', {
        event_type: 'service_booked',
        page_path: '/services',
        utm_source: String(utm_source || '').slice(0, 80),
        utm_medium: '',
        utm_campaign: String(utm_campaign || '').slice(0, 120),
      });

      return {
        id: bookingId,
        ticket_code: ticketCode,
        estimated_price_yer: estimatedPrice,
        status: 'received',
      };
    });

    res.status(201).json({ ok: true, booking });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'تعذر تسجيل طلب الصيانة' });
  }
});

app.get('/api/track', async (req, res) => {
  try {
    const code = String(req.query.code || '').trim().toUpperCase();
    const phone = normalizePhone(String(req.query.phone || ''));
    if (!code || !phone) {
      return res.status(400).json({ error: 'يرجى إدخال رقم الطلب/التذكرة ورقم الهاتف' });
    }

    if (code.startsWith('SRV-')) {
      const booking = await db.get(
        'SELECT * FROM service_bookings WHERE UPPER(ticket_code) = ?',
        [code]
      );
      if (!booking || normalizePhone(booking.customer_phone) !== phone) {
        return res.status(404).json({ error: 'لم يتم العثور على تذكرة مطابقة لهذه البيانات' });
      }
      return res.json({ type: 'service', record: booking });
    }

    const order = await db.get('SELECT * FROM orders WHERE UPPER(order_code) = ?', [code]);
    if (!order || normalizePhone(order.customer_phone) !== phone) {
      return res.status(404).json({ error: 'لم يتم العثور على طلب مطابق لهذه البيانات' });
    }
    const items = await db.all('SELECT * FROM order_items WHERE order_id = ?', [order.id]);
    res.json({ type: 'order', record: { ...order, items } });
  } catch (err) {
    res.status(500).json({ error: 'تعذر تتبع الحالة حالياً' });
  }
});

app.post('/api/contact', async (req, res) => {
  try {
    const { name, phone, subject = '', message } = req.body || {};
    if (!name || !phone || !message) {
      return res.status(400).json({ error: 'يرجى تعبئة الاسم ورقم الهاتف ونص الرسالة' });
    }
    const id = await db.insert('contact_messages', {
      name: String(name).trim(),
      phone: normalizePhone(phone) || String(phone).trim(),
      subject: String(subject).trim(),
      message: String(message).trim(),
      status: 'new',
    });
    res.status(201).json({ ok: true, id });
  } catch (err) {
    res.status(500).json({ error: 'تعذر إرسال الرسالة' });
  }
});

app.post('/api/analytics/track', async (req, res) => {
  try {
    const { event_type = 'page_view', page_path = '/', utm_source = '', utm_medium = '', utm_campaign = '' } = req.body || {};
    await db.insert('analytics_events', {
      event_type: String(event_type).slice(0, 50),
      page_path: String(page_path).slice(0, 120),
      utm_source: String(utm_source).slice(0, 80),
      utm_medium: String(utm_medium).slice(0, 80),
      utm_campaign: String(utm_campaign).slice(0, 120),
    });
    res.json({ ok: true });
  } catch {
    res.json({ ok: false });
  }
});

// Admin Auth
app.post('/api/admin/login', async (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ error: 'أدخل اسم المستخدم وكلمة المرور' });
    }
    const admin = await db.get('SELECT * FROM admins WHERE username = ?', [
      String(username).trim(),
    ]);
    if (!admin || !verifyPassword(password, admin.password_hash)) {
      return res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
    }
    const settings = await getSettingsMap();
    const token = signToken(
      { adminId: admin.id, username: admin.username },
      settings.session_secret
    );
    res.cookie('tp_admin_session', token, {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.json({ ok: true, admin: { id: admin.id, username: admin.username } });
  } catch (err) {
    res.status(500).json({ error: 'تعذر تسجيل الدخول' });
  }
});

app.post('/api/admin/logout', (req, res) => {
  res.clearCookie('tp_admin_session');
  res.json({ ok: true });
});

app.get('/api/admin/me', requireAdmin, (req, res) => {
  res.json({ ok: true, admin: { id: req.admin.adminId, username: req.admin.username } });
});

app.get('/api/admin/session', async (req, res) => {
  try {
    const settings = await getSettingsMap();
    const cookies = parseCookies(req.headers.cookie || '');
    const payload = verifyToken(cookies.tp_admin_session, settings.session_secret);
    if (!payload || !payload.adminId) {
      return res.json({ authenticated: false });
    }
    res.json({ authenticated: true, admin: { id: payload.adminId, username: payload.username } });
  } catch {
    res.json({ authenticated: false });
  }
});

// Admin Overview & Management
app.get('/api/admin/overview', requireAdmin, async (req, res) => {
  try {
    const productStats = await db.get(
      'SELECT COUNT(*) AS total_products, COALESCE(SUM(stock), 0) AS total_stock FROM products WHERE active = 1'
    );
    const orderStats = await db.get(
      `SELECT COUNT(*) AS total_orders,
              COALESCE(SUM(CASE WHEN status != 'cancelled' THEN total_yer ELSE 0 END), 0) AS total_sales_yer,
              COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) AS pending_orders
       FROM orders`
    );
    const bookingStats = await db.get(
      `SELECT COUNT(*) AS total_bookings,
              COALESCE(SUM(CASE WHEN status IN ('received', 'diagnosing', 'in_progress') THEN 1 ELSE 0 END), 0) AS active_bookings
       FROM service_bookings`
    );
    const msgStats = await db.get(
      "SELECT COUNT(*) AS unread_messages FROM contact_messages WHERE status = 'new'"
    );
    const campaigns = await db.all(
      `SELECT COALESCE(NULLIF(utm_source, ''), 'زيارة مباشرة') AS source,
              COALESCE(NULLIF(utm_campaign, ''), 'عام') AS campaign,
              COUNT(*) AS events_count,
              SUM(CASE WHEN event_type IN ('order_created', 'service_booked') THEN 1 ELSE 0 END) AS conversions
       FROM analytics_events
       GROUP BY source, campaign
       ORDER BY events_count DESC
       LIMIT 10`
    );

    res.json({
      stats: {
        total_products: Number(productStats.total_products || 0),
        total_stock: Number(productStats.total_stock || 0),
        total_orders: Number(orderStats.total_orders || 0),
        total_sales_yer: Number(orderStats.total_sales_yer || 0),
        pending_orders: Number(orderStats.pending_orders || 0),
        total_bookings: Number(bookingStats.total_bookings || 0),
        active_bookings: Number(bookingStats.active_bookings || 0),
        unread_messages: Number(msgStats.unread_messages || 0),
      },
      campaigns,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'تعذر تحميل الإحصائيات' });
  }
});

app.get('/api/admin/products', requireAdmin, async (req, res) => {
  try {
    const products = await db.all(
      `SELECT p.*, c.name_ar AS category_name, c.slug AS category_slug
       FROM products p JOIN categories c ON p.category_id = c.id
       ORDER BY p.id DESC`
    );
    const categories = await db.all('SELECT * FROM categories ORDER BY sort_order ASC');
    res.json({ products, categories });
  } catch (err) {
    res.status(500).json({ error: 'تعذر تحميل المنتجات' });
  }
});

app.post('/api/admin/products', requireAdmin, async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.name_ar || !b.brand || !b.category_id || b.price_yer === undefined) {
      return res.status(400).json({ error: 'يرجى إكمال الاسم والماركة والقسم والسعر' });
    }
    const slug = b.slug ? String(b.slug).trim() : makeSlug(b.name_ar);
    const specsJson =
      typeof b.specs_json === 'string' ? b.specs_json : JSON.stringify(b.specs_json || {});
    const id = await db.insert('products', {
      category_id: Number(b.category_id),
      slug,
      name_ar: String(b.name_ar).trim(),
      brand: String(b.brand).trim(),
      condition: String(b.condition || 'new'),
      storage: String(b.storage || '').trim(),
      ram: String(b.ram || '').trim(),
      color_ar: String(b.color_ar || '').trim(),
      price_yer: Math.max(0, Number(b.price_yer)),
      old_price_yer: Math.max(0, Number(b.old_price_yer || 0)),
      stock: Math.max(0, Number(b.stock || 0)),
      warranty_ar: String(b.warranty_ar || '').trim(),
      image_url: String(b.image_url || '/images/iphone-pro.svg').trim(),
      specs_json: specsJson,
      description_ar: String(b.description_ar || '').trim(),
      featured: b.featured ? 1 : 0,
      active: b.active === 0 || b.active === false ? 0 : 1,
    });
    const created = await db.get('SELECT * FROM products WHERE id = ?', [id]);
    res.status(201).json({ ok: true, product: created });
  } catch (err) {
    res.status(400).json({ error: 'تعذر إضافة المنتج: ' + err.message });
  }
});

app.put('/api/admin/products/:id', requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const b = req.body || {};
    const existing = await db.get('SELECT * FROM products WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ error: 'المنتج غير موجود' });

    await db.run(
      `UPDATE products SET
         category_id = ?, name_ar = ?, brand = ?, condition = ?,
         storage = ?, ram = ?, color_ar = ?, price_yer = ?, old_price_yer = ?,
         stock = ?, warranty_ar = ?, image_url = ?, description_ar = ?,
         featured = ?, active = ?
       WHERE id = ?`,
      [
        Number(b.category_id ?? existing.category_id),
        String(b.name_ar ?? existing.name_ar).trim(),
        String(b.brand ?? existing.brand).trim(),
        String(b.condition ?? existing.condition),
        String(b.storage ?? existing.storage).trim(),
        String(b.ram ?? existing.ram).trim(),
        String(b.color_ar ?? existing.color_ar).trim(),
        Math.max(0, Number(b.price_yer ?? existing.price_yer)),
        Math.max(0, Number(b.old_price_yer ?? existing.old_price_yer)),
        Math.max(0, Number(b.stock ?? existing.stock)),
        String(b.warranty_ar ?? existing.warranty_ar).trim(),
        String(b.image_url ?? existing.image_url).trim(),
        String(b.description_ar ?? existing.description_ar).trim(),
        b.featured !== undefined ? (b.featured ? 1 : 0) : existing.featured,
        b.active !== undefined ? (b.active ? 1 : 0) : existing.active,
        id,
      ]
    );
    const updated = await db.get('SELECT * FROM products WHERE id = ?', [id]);
    res.json({ ok: true, product: updated });
  } catch (err) {
    res.status(400).json({ error: 'تعذر تحديث المنتج' });
  }
});

app.delete('/api/admin/products/:id', requireAdmin, async (req, res) => {
  try {
    await db.run('DELETE FROM products WHERE id = ?', [Number(req.params.id)]);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: 'تعذر حذف المنتج' });
  }
});

app.get('/api/admin/orders', requireAdmin, async (req, res) => {
  try {
    const orders = await db.all('SELECT * FROM orders ORDER BY id DESC');
    for (const order of orders) {
      order.items = await db.all('SELECT * FROM order_items WHERE order_id = ?', [order.id]);
    }
    res.json({ orders });
  } catch (err) {
    res.status(500).json({ error: 'تعذر جلب الطلبات' });
  }
});

app.patch('/api/admin/orders/:id', requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { status, notes } = req.body || {};
    const valid = ['pending', 'confirmed', 'preparing', 'completed', 'cancelled'];
    if (status && !valid.includes(status)) {
      return res.status(400).json({ error: 'حالة غير صالحة' });
    }
    const existing = await db.get('SELECT * FROM orders WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ error: 'الطلب غير موجود' });

    await db.run('UPDATE orders SET status = ?, notes = ? WHERE id = ?', [
      status || existing.status,
      notes !== undefined ? String(notes) : existing.notes,
      id,
    ]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'تعذر تحديث الطلب' });
  }
});

app.get('/api/admin/bookings', requireAdmin, async (req, res) => {
  try {
    const bookings = await db.all('SELECT * FROM service_bookings ORDER BY id DESC');
    res.json({ bookings });
  } catch (err) {
    res.status(500).json({ error: 'تعذر جلب حجوزات الصيانة' });
  }
});

app.patch('/api/admin/bookings/:id', requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { status, estimated_price_yer, notes } = req.body || {};
    const valid = ['received', 'diagnosing', 'in_progress', 'ready', 'delivered'];
    if (status && !valid.includes(status)) {
      return res.status(400).json({ error: 'حالة تذكرة غير صالحة' });
    }
    const existing = await db.get('SELECT * FROM service_bookings WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ error: 'التذكرة غير موجودة' });

    await db.run(
      'UPDATE service_bookings SET status = ?, estimated_price_yer = ?, notes = ? WHERE id = ?',
      [
        status || existing.status,
        estimated_price_yer !== undefined
          ? Math.max(0, Number(estimated_price_yer))
          : existing.estimated_price_yer,
        notes !== undefined ? String(notes) : existing.notes,
        id,
      ]
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'تعذر تحديث تذكرة الصيانة' });
  }
});

app.get('/api/admin/promos', requireAdmin, async (req, res) => {
  try {
    const promos = await db.all('SELECT * FROM promo_codes ORDER BY id DESC');
    res.json({ promos });
  } catch (err) {
    res.status(500).json({ error: 'تعذر جلب الكوبونات' });
  }
});

app.post('/api/admin/promos', requireAdmin, async (req, res) => {
  try {
    const { code, discount_type = 'percent', discount_value, min_order_yer = 0 } = req.body || {};
    if (!code || !discount_value) {
      return res.status(400).json({ error: 'أدخل الكود وقيمة الخصم' });
    }
    const id = await db.insert('promo_codes', {
      code: String(code).trim().toUpperCase(),
      discount_type: discount_type === 'fixed' ? 'fixed' : 'percent',
      discount_value: Math.max(1, Number(discount_value)),
      min_order_yer: Math.max(0, Number(min_order_yer || 0)),
      active: 1,
      usage_count: 0,
    });
    res.status(201).json({ ok: true, id });
  } catch (err) {
    res.status(400).json({ error: 'تعذر إنشاء الكوبون — قد يكون موجوداً مسبقاً' });
  }
});

app.patch('/api/admin/promos/:id', requireAdmin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const active = req.body.active ? 1 : 0;
    await db.run('UPDATE promo_codes SET active = ? WHERE id = ?', [active, id]);
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'تعذر تحديث الكوبون' });
  }
});

app.delete('/api/admin/promos/:id', requireAdmin, async (req, res) => {
  try {
    await db.run('DELETE FROM promo_codes WHERE id = ?', [Number(req.params.id)]);
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'تعذر حذف الكوبون' });
  }
});

app.get('/api/admin/messages', requireAdmin, async (req, res) => {
  try {
    const messages = await db.all('SELECT * FROM contact_messages ORDER BY id DESC');
    res.json({ messages });
  } catch {
    res.status(500).json({ error: 'تعذر جلب الرسائل' });
  }
});

app.patch('/api/admin/messages/:id', requireAdmin, async (req, res) => {
  try {
    await db.run('UPDATE contact_messages SET status = ? WHERE id = ?', [
      String(req.body.status || 'read'),
      Number(req.params.id),
    ]);
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'تعذر تحديث الرسالة' });
  }
});

app.get('/api/admin/settings', requireAdmin, async (req, res) => {
  try {
    const settings = await getPublicSettings();
    res.json({ settings });
  } catch {
    res.status(500).json({ error: 'تعذر جلب الإعدادات' });
  }
});

app.put('/api/admin/settings', requireAdmin, async (req, res) => {
  try {
    const allowedKeys = [
      'store_name',
      'store_name_en',
      'store_tagline',
      'phone',
      'whatsapp',
      'address',
      'city',
      'working_hours',
      'currency',
      'exchange_rate_note',
      'ga_measurement_id',
      'google_ads_id',
      'google_ads_conversion_label',
      'google_site_verification',
    ];
    for (const key of allowedKeys) {
      if (req.body[key] !== undefined) {
        const val = String(req.body[key]).trim();
        const exists = await db.get('SELECT key FROM store_settings WHERE key = ?', [key]);
        if (exists) {
          await db.run('UPDATE store_settings SET value = ? WHERE key = ?', [val, key]);
        } else {
          await db.run('INSERT INTO store_settings (key, value) VALUES (?, ?)', [key, val]);
        }
      }
    }
    res.json({ ok: true, settings: await getPublicSettings() });
  } catch (err) {
    res.status(500).json({ error: 'تعذر حفظ الإعدادات' });
  }
});

app.post('/api/admin/password', requireAdmin, async (req, res) => {
  try {
    const { current_password, new_password } = req.body || {};
    if (!current_password || !new_password || String(new_password).length < 6) {
      return res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل' });
    }
    const admin = await db.get('SELECT * FROM admins WHERE id = ?', [req.admin.adminId]);
    if (!admin || !verifyPassword(current_password, admin.password_hash)) {
      return res.status(401).json({ error: 'كلمة المرور الحالية غير صحيحة' });
    }
    await db.run('UPDATE admins SET password_hash = ? WHERE id = ?', [
      hashPassword(new_password),
      admin.id,
    ]);
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'تعذر تغيير كلمة المرور' });
  }
});

async function start() {
  await db.init();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Top Phone server listening on http://localhost:${PORT} (db: ${db.mode})`);
  });
}

if (require.main === module) {
  start().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

module.exports = { app, start };
