(function () {
  const state = {
    settings: {},
    categories: [],
    services: [],
    brands: [],
    products: [],
    cart: JSON.parse(localStorage.getItem('topphone_cart') || '[]'),
    promo: null,
    filters: {
      category: 'all',
      brand: 'all',
      sort: 'featured',
      search: '',
    },
    serviceFilter: 'all',
    utm: captureUtm(),
  };

  function captureUtm() {
    const params = new URLSearchParams(window.location.search);
    const saved = JSON.parse(sessionStorage.getItem('topphone_utm') || '{}');
    const utm_source = params.get('utm_source') || saved.utm_source || '';
    const utm_medium = params.get('utm_medium') || saved.utm_medium || '';
    const utm_campaign = params.get('utm_campaign') || saved.utm_campaign || '';
    const result = { utm_source, utm_medium, utm_campaign };
    if (utm_source || utm_campaign) {
      sessionStorage.setItem('topphone_utm', JSON.stringify(result));
    }
    return result;
  }

  function escapeHtml(val = '') {
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatYer(amount) {
    const currency = state.settings.currency || 'ر.ي';
    return `${Number(amount || 0).toLocaleString('en-US')} ${currency}`;
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.classList.add('hidden'), 2800);
  }

  function fireAdsConversion(valueYer = 0) {
    try {
      const cfg = window.__TOPPHONE_ADS__;
      if (typeof window.gtag === 'function' && cfg && cfg.adsId && cfg.conversionLabel) {
        window.gtag('event', 'conversion', {
          send_to: `${cfg.adsId}/${cfg.conversionLabel}`,
          value: Number(valueYer || 0),
          currency: 'YER',
        });
      }
    } catch {
      // Ignore if gtag is not configured
    }
  }

  function normalizePhoneLocal(phone = '') {
    let digits = String(phone).replace(/\D+/g, '');
    if (digits.startsWith('00967')) digits = digits.slice(5);
    else if (digits.startsWith('967') && digits.length > 9) digits = digits.slice(3);
    if (digits.startsWith('0') && digits.length === 10) digits = digits.slice(1);
    return digits;
  }

  function handleStaticApi(url, options = {}) {
    const snap = window.__STATIC_STORE_DATA__;
    const method = String(options.method || 'GET').toUpperCase();
    const body = options.body ? JSON.parse(options.body) : {};
    const parsed = new URL(url, window.location.origin);
    const pathname = parsed.pathname;

    if (pathname === '/api/store') {
      return {
        settings: snap.settings,
        categories: snap.categories,
        services: snap.services,
        brands: snap.brands,
      };
    }

    if (pathname === '/api/products') {
      const cat = parsed.searchParams.get('category');
      const brand = parsed.searchParams.get('brand');
      const search = (parsed.searchParams.get('search') || '').trim().toLowerCase();
      const sort = parsed.searchParams.get('sort') || 'featured';
      let list = snap.products.slice();
      if (cat && cat !== 'all') list = list.filter((p) => p.category_slug === cat);
      if (brand && brand !== 'all') list = list.filter((p) => p.brand === brand);
      if (search) {
        list = list.filter((p) =>
          [p.name_ar, p.brand, p.description_ar, p.storage]
            .join(' ')
            .toLowerCase()
            .includes(search)
        );
      }
      if (sort === 'price_asc') list.sort((a, b) => a.price_yer - b.price_yer);
      else if (sort === 'price_desc') list.sort((a, b) => b.price_yer - a.price_yer);
      else if (sort === 'newest') list.sort((a, b) => b.id - a.id);
      else list.sort((a, b) => b.featured - a.featured || b.id - a.id);
      return { products: list };
    }

    if (pathname.startsWith('/api/products/')) {
      const slug = decodeURIComponent(pathname.replace('/api/products/', ''));
      const product = snap.products.find((p) => p.slug === slug);
      if (!product) throw new Error('المنتج غير موجود');
      const related = snap.products
        .filter((p) => p.category_id === product.category_id && p.id !== product.id)
        .slice(0, 3);
      return { product, related };
    }

    if (pathname === '/api/promo/validate' && method === 'POST') {
      const code = String(body.code || '').trim().toUpperCase();
      const subtotal = Number(body.subtotal_yer || 0);
      const promo = (snap.promo_codes || []).find((c) => c.code.toUpperCase() === code && c.active);
      if (!promo) throw new Error('كود الخصم غير صالح أو منتهي');
      if (subtotal < Number(promo.min_order_yer)) {
        throw new Error(`الحد الأدنى لاستخدام الكود هو ${Number(promo.min_order_yer).toLocaleString('en-US')} ر.ي`);
      }
      const discount =
        promo.discount_type === 'percent'
          ? Math.round((subtotal * Number(promo.discount_value)) / 100)
          : Math.min(subtotal, Number(promo.discount_value));
      return {
        valid: true,
        code: promo.code,
        discount_type: promo.discount_type,
        discount_value: promo.discount_value,
        discount_yer: discount,
      };
    }

    if (pathname === '/api/orders' && method === 'POST') {
      const cleanPhone = normalizePhoneLocal(body.customer_phone);
      if (!body.customer_name || cleanPhone.length < 7 || !body.address) {
        throw new Error('يرجى إكمال الاسم والهاتف والعنوان');
      }
      let subtotal = 0;
      const items = (body.items || []).map((it) => {
        const p = snap.products.find((x) => Number(x.id) === Number(it.product_id));
        if (!p) throw new Error('أحد المنتجات غير متاح');
        const qty = Math.max(1, Number(it.quantity || 1));
        subtotal += p.price_yer * qty;
        return { product_id: p.id, product_name: p.name_ar, unit_price_yer: p.price_yer, quantity: qty };
      });
      let discount = 0;
      const code = String(body.promo_code || '').trim().toUpperCase();
      const promo = (snap.promo_codes || []).find((c) => c.code.toUpperCase() === code && c.active);
      if (promo && subtotal >= Number(promo.min_order_yer)) {
        discount =
          promo.discount_type === 'percent'
            ? Math.round((subtotal * Number(promo.discount_value)) / 100)
            : Math.min(subtotal, Number(promo.discount_value));
      }
      const total = Math.max(0, subtotal - discount);
      const localOrders = JSON.parse(localStorage.getItem('topphone_local_orders') || '[]');
      const orderCode = `TP-2026-${1002 + localOrders.length}`;
      const orderRecord = {
        order_code: orderCode,
        customer_name: body.customer_name,
        customer_phone: cleanPhone,
        subtotal_yer: subtotal,
        discount_yer: discount,
        total_yer: total,
        status: 'pending',
        notes: 'تم حفظ الطلب محلياً — يرجى تأكيده عبر واتساب توب فون (776555159)',
        items,
      };
      localOrders.push(orderRecord);
      localStorage.setItem('topphone_local_orders', JSON.stringify(localOrders));
      return { ok: true, order: orderRecord };
    }

    if (pathname === '/api/service-bookings' && method === 'POST') {
      const cleanPhone = normalizePhoneLocal(body.customer_phone);
      if (!body.customer_name || cleanPhone.length < 7 || !body.device_model) {
        throw new Error('يرجى إدخال الاسم ورقم الهاتف وموديل الجهاز');
      }
      const matched = snap.services.find((s) => s.name_ar === body.service_name);
      const localBookings = JSON.parse(localStorage.getItem('topphone_local_bookings') || '[]');
      const ticketCode = `SRV-2026-${102 + localBookings.length}`;
      const record = {
        ticket_code: ticketCode,
        customer_name: body.customer_name,
        customer_phone: cleanPhone,
        device_brand: body.device_brand,
        device_model: body.device_model,
        service_type: body.service_type,
        service_name: body.service_name,
        estimated_price_yer: matched ? matched.estimated_price_yer : 0,
        status: 'received',
        notes: 'تم التسجيل — يرجى إرسال التذكرة لواتساب المركز (776555159)',
      };
      localBookings.push(record);
      localStorage.setItem('topphone_local_bookings', JSON.stringify(localBookings));
      return { ok: true, booking: record };
    }

    if (pathname === '/api/track') {
      const code = String(parsed.searchParams.get('code') || '').trim().toUpperCase();
      const phone = normalizePhoneLocal(parsed.searchParams.get('phone') || '');
      const localOrders = JSON.parse(localStorage.getItem('topphone_local_orders') || '[]');
      const localBookings = JSON.parse(localStorage.getItem('topphone_local_bookings') || '[]');
      const allOrders = [...(snap.sample_orders || []), ...localOrders];
      const allBookings = [...(snap.sample_bookings || []), ...localBookings];
      if (code.startsWith('SRV-')) {
        const b = allBookings.find((x) => x.ticket_code.toUpperCase() === code && normalizePhoneLocal(x.customer_phone) === phone);
        if (!b) throw new Error('لم يتم العثور على تذكرة مطابقة لهذه البيانات');
        return { type: 'service', record: b };
      }
      const o = allOrders.find((x) => x.order_code.toUpperCase() === code && normalizePhoneLocal(x.customer_phone) === phone);
      if (!o) throw new Error('لم يتم العثور على طلب مطابق لهذه البيانات');
      return { type: 'order', record: o };
    }

    if (pathname === '/api/contact' && method === 'POST') {
      return { ok: true, id: Date.now() };
    }

    return { ok: true };
  }

  async function api(url, options = {}) {
    if (window.__STATIC_STORE_DATA__) {
      return handleStaticApi(url, options);
    }
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'حدث خطأ غير متوقع');
    return data;
  }

  async function initStore() {
    try {
      const data = await api('/api/store');
      state.settings = data.settings || {};
      state.categories = data.categories || [];
      state.services = data.services || [];
      state.brands = data.brands || [];

      applyStoreSettings();
      renderCategoryTabs();
      renderBrandOptions();
      renderServicesList();
      populateBookingServices();
      await loadProducts();
      renderCart();

      if (window.__INITIAL_PRODUCT_SLUG__) {
        openProductModalBySlug(window.__INITIAL_PRODUCT_SLUG__);
      }

      api('/api/analytics/track', {
        method: 'POST',
        body: JSON.stringify({
          event_type: 'page_view',
          page_path: window.location.pathname,
          ...state.utm,
        }),
      }).catch(() => {});
    } catch (err) {
      showToast(err.message);
    }
  }

  function applyStoreSettings() {
    const s = state.settings;
    const phone = s.phone || '776555159';
    const wa = s.whatsapp || `967${phone}`;
    const address = s.address || 'ذمار - خط رداع - مدخل بيت المحافظ';

    document.getElementById('topbar-address').textContent = address;
    document.getElementById('topbar-phone').textContent = phone;
    document.getElementById('topbar-phone-link').href = `tel:+967${phone}`;
    document.getElementById('topbar-wa-link').href = `https://wa.me/${wa}`;
    document.getElementById('header-store-name').textContent = s.store_name || 'توب فون';
    document.getElementById('header-tagline').textContent =
      s.store_tagline || 'جوالات • إكسسوارات • صيانة • برمجة';
    document.getElementById('hero-location').textContent = address;
    document.getElementById('hero-wa-btn').href = `https://wa.me/${wa}`;
    document.getElementById('contact-address').textContent = address;
    document.getElementById('contact-phone-link').textContent = phone;
    document.getElementById('contact-phone-link').href = `tel:+967${phone}`;
    document.getElementById('contact-hours').textContent = s.working_hours || '';
    document.getElementById('contact-wa-btn').href = `https://wa.me/${wa}`;
    document.getElementById('footer-address').textContent = `${address} | هاتف: ${phone}`;
    if (s.exchange_rate_note) {
      document.getElementById('currency-note').textContent = s.exchange_rate_note;
    }
  }

  function renderCategoryTabs() {
    const container = document.getElementById('category-tabs');
    const tabs = [
      `<button type="button" class="cat-tab ${state.filters.category === 'all' ? 'active' : ''}" data-category="all">الكل</button>`,
      ...state.categories.map(
        (c) =>
          `<button type="button" class="cat-tab ${state.filters.category === c.slug ? 'active' : ''}" data-category="${escapeHtml(c.slug)}">${escapeHtml(c.name_ar)}</button>`
      ),
    ];
    container.innerHTML = tabs.join('');
    container.querySelectorAll('.cat-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.filters.category = btn.dataset.category;
        renderCategoryTabs();
        loadProducts();
      });
    });
  }

  function renderBrandOptions() {
    const select = document.getElementById('brand-filter');
    select.innerHTML =
      '<option value="all">كل الماركات</option>' +
      state.brands
        .map((b) => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`)
        .join('');
  }

  async function loadProducts() {
    const grid = document.getElementById('product-grid');
    grid.innerHTML = '<div class="loading-state">جاري تحديث قائمة المنتجات...</div>';

    const params = new URLSearchParams();
    if (state.filters.category !== 'all') params.set('category', state.filters.category);
    if (state.filters.brand !== 'all') params.set('brand', state.filters.brand);
    if (state.filters.sort) params.set('sort', state.filters.sort);
    if (state.filters.search) params.set('search', state.filters.search);

    try {
      const data = await api(`/api/products?${params.toString()}`);
      state.products = data.products || [];
      renderProducts();
    } catch (err) {
      grid.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
    }
  }

  function conditionLabel(cond) {
    if (cond === 'used') return 'مستعمل مضمون';
    if (cond === 'accessory') return 'إكسسوار أصلي';
    return 'جديد';
  }

  function renderProducts() {
    const grid = document.getElementById('product-grid');
    if (state.products.length === 0) {
      grid.innerHTML =
        '<div class="empty-state">لا توجد منتجات مطابقة لبحثك حالياً — جرب تغيير القسم أو كلمة البحث.</div>';
      return;
    }

    grid.innerHTML = state.products
      .map((p) => {
        const hasDiscount = Number(p.old_price_yer) > Number(p.price_yer);
        const pct = hasDiscount
          ? Math.round(((p.old_price_yer - p.price_yer) / p.old_price_yer) * 100)
          : 0;
        const inStock = Number(p.stock) > 0;
        const metaParts = [p.brand, p.storage, p.color_ar].filter(Boolean).join(' • ');

        return `
        <article class="product-card" data-product-id="${p.id}">
          <div class="product-media" data-open-slug="${escapeHtml(p.slug)}">
            <img src="${escapeHtml(p.image_url || '/images/iphone-pro.svg')}" alt="${escapeHtml(p.name_ar)}" loading="lazy">
            <div class="badge-row">
              <span class="badge ${p.condition === 'used' ? 'badge-used' : 'badge-new'}">${conditionLabel(p.condition)}</span>
              ${hasDiscount ? `<span class="badge badge-discount">وفر ${pct}%</span>` : ''}
            </div>
          </div>
          <div class="product-body">
            <div class="product-meta">${escapeHtml(metaParts)}</div>
            <h3 class="product-title" data-open-slug="${escapeHtml(p.slug)}">${escapeHtml(p.name_ar)}</h3>
            <div class="product-warranty">${escapeHtml(p.warranty_ar || 'مضمون من توب فون')}</div>
            <div class="product-price-row">
              <div>
                <div class="price-current">${formatYer(p.price_yer)}</div>
                ${hasDiscount ? `<div class="price-old">${formatYer(p.old_price_yer)}</div>` : ''}
              </div>
              <span class="stock-tag ${inStock ? 'stock-ok' : 'stock-out'}">
                ${inStock ? `متوفر (${p.stock})` : 'نفذت الكمية'}
              </span>
            </div>
            <div class="product-actions">
              <button type="button" class="btn btn-primary" data-add-cart="${p.id}" ${inStock ? '' : 'disabled'}>
                ${inStock ? 'أضف للسلة' : 'غير متوفر'}
              </button>
              <button type="button" class="btn btn-secondary" data-open-slug="${escapeHtml(p.slug)}">التفاصيل</button>
            </div>
          </div>
        </article>`;
      })
      .join('');

    grid.querySelectorAll('[data-add-cart]').forEach((btn) => {
      btn.addEventListener('click', () => addToCart(Number(btn.dataset.addCart)));
    });
    grid.querySelectorAll('[data-open-slug]').forEach((el) => {
      el.addEventListener('click', () => openProductModalBySlug(el.dataset.openSlug));
    });
  }

  async function openProductModalBySlug(slug) {
    const backdrop = document.getElementById('product-modal-backdrop');
    const content = document.getElementById('product-modal-content');
    backdrop.classList.remove('hidden');
    content.innerHTML = '<div class="loading-state">جاري تحميل تفاصيل المنتج...</div>';

    try {
      const data = await api(`/api/products/${encodeURIComponent(slug)}`);
      const p = data.product;
      let specs = {};
      try {
        specs = JSON.parse(p.specs_json || '{}');
      } catch {
        specs = {};
      }
      const wa = state.settings.whatsapp || '967776555159';
      const waText = encodeURIComponent(
        `مرحباً توب فون، أرغب بشراء: ${p.name_ar} بسعر ${formatYer(p.price_yer)}`
      );
      const specsRows = Object.entries(specs)
        .map(([k, v]) => `<tr><td>${escapeHtml(k.replace(/_/g, ' '))}</td><td>${escapeHtml(v)}</td></tr>`)
        .join('');

      content.innerHTML = `
        <div class="product-modal-grid">
          <div>
            <img src="${escapeHtml(p.image_url)}" alt="${escapeHtml(p.name_ar)}" style="border-radius:14px;background:#efece4;">
          </div>
          <div>
            <span class="badge ${p.condition === 'used' ? 'badge-used' : 'badge-new'}">${conditionLabel(p.condition)}</span>
            <h2 id="modal-product-title" style="margin:0.5rem 0 0.35rem;">${escapeHtml(p.name_ar)}</h2>
            <p style="margin:0 0 0.6rem;color:var(--ink-muted);">${escapeHtml(p.description_ar)}</p>
            <div style="display:flex;align-items:baseline;gap:0.8rem;margin:0.7rem 0;">
              <strong class="price-current" style="font-size:1.4rem;">${formatYer(p.price_yer)}</strong>
              ${Number(p.old_price_yer) > Number(p.price_yer) ? `<span class="price-old">${formatYer(p.old_price_yer)}</span>` : ''}
            </div>
            <p style="margin:0 0 0.7rem;color:var(--success);font-weight:700;">${escapeHtml(p.warranty_ar)}</p>
            ${specsRows ? `<table class="specs-table">${specsRows}</table>` : ''}
            <div style="display:flex;flex-wrap:wrap;gap:0.65rem;margin-top:1rem;">
              <button type="button" class="btn btn-primary" id="modal-add-cart-btn" ${p.stock > 0 ? '' : 'disabled'}>أضف للسلة</button>
              <a href="https://wa.me/${wa}?text=${waText}" target="_blank" rel="noopener" class="btn btn-whatsapp">طلب سريع عبر واتساب</a>
            </div>
          </div>
        </div>
      `;

      document.getElementById('modal-add-cart-btn').addEventListener('click', () => {
        addToCart(p.id, p);
        backdrop.classList.add('hidden');
        openCartDrawer();
      });
    } catch (err) {
      content.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
    }
  }

  // Services & Booking
  function renderServicesList() {
    const list = document.getElementById('service-list');
    const filtered = state.services.filter((s) =>
      state.serviceFilter === 'all' ? true : s.type === state.serviceFilter
    );

    list.innerHTML = filtered
      .map(
        (s) => `
      <div class="service-card">
        <div>
          <span class="service-type-pill ${s.type === 'software' ? 'pill-software' : 'pill-repair'}">
            ${s.type === 'software' ? 'قسم البرمجة والسوفتوير' : 'قسم الصيانة (هاردوير)'}
          </span>
          <h3>${escapeHtml(s.name_ar)}</h3>
          <p>${escapeHtml(s.description_ar)}</p>
          <div class="service-facts">
            <span>التكلفة التقديرية: ${formatYer(s.estimated_price_yer)}</span>
            <span>المدة: ${escapeHtml(s.estimated_time_ar)}</span>
            <span>${escapeHtml(s.warranty_ar)}</span>
          </div>
        </div>
        <button type="button" class="btn btn-secondary" data-pick-service="${escapeHtml(s.name_ar)}" data-pick-type="${escapeHtml(s.type)}">
          احجز الآن
        </button>
      </div>`
      )
      .join('');

    list.querySelectorAll('[data-pick-service]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById('bk-type').value = btn.dataset.pickType;
        populateBookingServices();
        document.getElementById('bk-service').value = btn.dataset.pickService;
        document.getElementById('bk-name').focus();
      });
    });
  }

  function populateBookingServices() {
    const type = document.getElementById('bk-type').value;
    const select = document.getElementById('bk-service');
    const matching = state.services.filter((s) => s.type === type);
    select.innerHTML = matching
      .map(
        (s) =>
          `<option value="${escapeHtml(s.name_ar)}">${escapeHtml(s.name_ar)} (${formatYer(s.estimated_price_yer)})</option>`
      )
      .join('');
  }

  // Cart & Checkout
  function saveCart() {
    localStorage.setItem('topphone_cart', JSON.stringify(state.cart));
  }

  function addToCart(productId, productObj = null) {
    const product = productObj || state.products.find((p) => Number(p.id) === Number(productId));
    if (!product || Number(product.stock) <= 0) return;
    const existing = state.cart.find((c) => Number(c.product_id) === Number(product.id));
    if (existing) {
      if (existing.quantity >= Number(product.stock)) {
        showToast('وصلت للحد الأقصى المتوفر في المخزون');
        return;
      }
      existing.quantity += 1;
    } else {
      state.cart.push({
        product_id: product.id,
        name_ar: product.name_ar,
        price_yer: Number(product.price_yer),
        image_url: product.image_url,
        stock: Number(product.stock),
        quantity: 1,
      });
    }
    saveCart();
    renderCart();
    showToast('تمت إضافة المنتج إلى السلة');
  }

  function updateCartQty(productId, delta) {
    const idx = state.cart.findIndex((c) => Number(c.product_id) === Number(productId));
    if (idx === -1) return;
    const item = state.cart[idx];
    const nextQty = item.quantity + delta;
    if (nextQty <= 0) {
      state.cart.splice(idx, 1);
    } else if (nextQty > item.stock) {
      showToast('الكمية المطلوبة غير متوفرة');
      return;
    } else {
      item.quantity = nextQty;
    }
    state.promo = null;
    document.getElementById('promo-feedback').textContent = '';
    saveCart();
    renderCart();
  }

  function getCartTotals() {
    const subtotal = state.cart.reduce((sum, item) => sum + item.price_yer * item.quantity, 0);
    let discount = 0;
    if (state.promo) {
      if (subtotal < Number(state.promo.min_order_yer || 0)) {
        state.promo = null;
      } else if (state.promo.discount_type === 'percent') {
        discount = Math.round((subtotal * Number(state.promo.discount_value)) / 100);
      } else {
        discount = Math.min(subtotal, Number(state.promo.discount_value));
      }
    }
    return { subtotal, discount, total: Math.max(0, subtotal - discount) };
  }

  function renderCart() {
    const count = state.cart.reduce((s, i) => s + i.quantity, 0);
    document.getElementById('cart-count-badge').textContent = count;

    const container = document.getElementById('cart-items-container');
    const checkoutBtn = document.getElementById('open-checkout-btn');

    if (state.cart.length === 0) {
      container.innerHTML =
        '<div class="empty-state">سلة المشتريات فارغة — أضف هواتف أو إكسسوارات للبدء.</div>';
      checkoutBtn.disabled = true;
    } else {
      checkoutBtn.disabled = false;
      container.innerHTML = state.cart
        .map(
          (item) => `
        <div class="cart-item">
          <img src="${escapeHtml(item.image_url)}" alt="${escapeHtml(item.name_ar)}">
          <div>
            <strong style="font-size:0.9rem;display:block;">${escapeHtml(item.name_ar)}</strong>
            <span style="font-size:0.84rem;color:var(--primary);font-weight:700;">${formatYer(item.price_yer)}</span>
            <div class="qty-controls">
              <button type="button" class="qty-btn" data-qty-delta="-1" data-id="${item.product_id}">-</button>
              <span>${item.quantity}</span>
              <button type="button" class="qty-btn" data-qty-delta="1" data-id="${item.product_id}">+</button>
            </div>
          </div>
          <button type="button" class="remove-item-btn" data-remove-id="${item.product_id}">حذف</button>
        </div>`
        )
        .join('');

      container.querySelectorAll('[data-qty-delta]').forEach((btn) => {
        btn.addEventListener('click', () =>
          updateCartQty(Number(btn.dataset.id), Number(btn.dataset.qtyDelta))
        );
      });
      container.querySelectorAll('[data-remove-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.cart = state.cart.filter((i) => Number(i.product_id) !== Number(btn.dataset.removeId));
          saveCart();
          renderCart();
        });
      });
    }

    const { subtotal, discount, total } = getCartTotals();
    document.getElementById('cart-subtotal').textContent = formatYer(subtotal);
    const discountRow = document.getElementById('cart-discount-row');
    if (discount > 0) {
      discountRow.classList.remove('hidden');
      document.getElementById('cart-discount').textContent = `- ${formatYer(discount)}`;
    } else {
      discountRow.classList.add('hidden');
    }
    document.getElementById('cart-total').textContent = formatYer(total);
  }

  function openCartDrawer() {
    document.getElementById('cart-drawer').classList.add('open');
    document.getElementById('cart-backdrop').classList.remove('hidden');
  }

  function closeCartDrawer() {
    document.getElementById('cart-drawer').classList.remove('open');
    document.getElementById('cart-backdrop').classList.add('hidden');
  }

  // Event Listeners
  function bindEvents() {
    document.getElementById('mobile-menu-btn').addEventListener('click', () => {
      document.getElementById('main-nav').classList.toggle('open');
    });

    document.getElementById('cart-open-btn').addEventListener('click', openCartDrawer);
    document.getElementById('cart-close-btn').addEventListener('click', closeCartDrawer);
    document.getElementById('cart-backdrop').addEventListener('click', closeCartDrawer);

    document.getElementById('close-product-modal').addEventListener('click', () => {
      document.getElementById('product-modal-backdrop').classList.add('hidden');
    });
    document.getElementById('product-modal-backdrop').addEventListener('click', (e) => {
      if (e.target.id === 'product-modal-backdrop') {
        e.currentTarget.classList.add('hidden');
      }
    });

    document.getElementById('close-checkout-modal').addEventListener('click', () => {
      document.getElementById('checkout-modal-backdrop').classList.add('hidden');
    });

    let searchTimer;
    document.getElementById('search-input').addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.filters.search = e.target.value.trim();
        loadProducts();
      }, 280);
    });

    document.getElementById('brand-filter').addEventListener('change', (e) => {
      state.filters.brand = e.target.value;
      loadProducts();
    });

    document.getElementById('sort-filter').addEventListener('change', (e) => {
      state.filters.sort = e.target.value;
      loadProducts();
    });

    document.querySelectorAll('.srv-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.srv-tab').forEach((t) => t.classList.remove('active'));
        tab.classList.add('active');
        state.serviceFilter = tab.dataset.srvType;
        renderServicesList();
      });
    });

    document.getElementById('bk-type').addEventListener('change', populateBookingServices);

    document.getElementById('apply-promo-btn').addEventListener('click', async () => {
      const code = document.getElementById('promo-input').value.trim();
      const feedback = document.getElementById('promo-feedback');
      const { subtotal } = getCartTotals();
      if (!code) return;
      try {
        const res = await api('/api/promo/validate', {
          method: 'POST',
          body: JSON.stringify({ code, subtotal_yer: subtotal }),
        });
        state.promo = {
          code: res.code,
          discount_type: res.discount_type,
          discount_value: res.discount_value,
          min_order_yer: 0,
        };
        feedback.style.color = 'var(--success)';
        feedback.textContent = `تم تفعيل الكود ${res.code} — خصم ${formatYer(res.discount_yer)}`;
        renderCart();
      } catch (err) {
        state.promo = null;
        feedback.style.color = 'var(--danger)';
        feedback.textContent = err.message;
        renderCart();
      }
    });

    document.getElementById('open-checkout-btn').addEventListener('click', () => {
      closeCartDrawer();
      const { subtotal, discount, total } = getCartTotals();
      document.getElementById('checkout-summary').innerHTML = `
        <div>عدد الأصناف: <strong>${state.cart.reduce((s, i) => s + i.quantity, 0)}</strong></div>
        <div>المجموع: <strong>${formatYer(subtotal)}</strong> ${discount ? `| الخصم: <strong>${formatYer(discount)}</strong>` : ''}</div>
        <div>الإجمالي للدفع: <strong style="color:var(--primary);">${formatYer(total)}</strong></div>
      `;
      document.getElementById('checkout-result').classList.add('hidden');
      document.getElementById('checkout-form').classList.remove('hidden');
      document.getElementById('checkout-modal-backdrop').classList.remove('hidden');
    });

    document.getElementById('checkout-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const resultBox = document.getElementById('checkout-result');
      resultBox.classList.add('hidden');
      resultBox.classList.remove('error');

      try {
        const payload = {
          customer_name: document.getElementById('co-name').value.trim(),
          customer_phone: document.getElementById('co-phone').value.trim(),
          city: document.getElementById('co-city').value,
          delivery_method: document.getElementById('co-delivery').value,
          address: document.getElementById('co-address').value.trim(),
          payment_method: document.getElementById('co-payment').value,
          notes: document.getElementById('co-notes').value.trim(),
          promo_code: state.promo ? state.promo.code : '',
          items: state.cart.map((i) => ({ product_id: i.product_id, quantity: i.quantity })),
          utm_source: state.utm.utm_source,
          utm_campaign: state.utm.utm_campaign,
        };

        const data = await api('/api/orders', {
          method: 'POST',
          body: JSON.stringify(payload),
        });

        fireAdsConversion(data.order.total_yer);

        const wa = state.settings.whatsapp || '967776555159';
        const waMsg = encodeURIComponent(
          `مرحباً توب فون، تم إرسال طلبي رقم ${data.order.order_code} بإجمالي ${formatYer(data.order.total_yer)} باسم ${payload.customer_name}`
        );

        document.getElementById('checkout-form').classList.add('hidden');
        resultBox.innerHTML = `
          <h4 style="margin:0 0 0.4rem;">تم استلام طلبك بنجاح!</h4>
          <p style="margin:0 0 0.5rem;">رقم الطلب للمتابعة: <strong dir="ltr">${escapeHtml(data.order.order_code)}</strong></p>
          <p style="margin:0 0 0.85rem;">الإجمالي: <strong>${formatYer(data.order.total_yer)}</strong></p>
          <a href="https://wa.me/${wa}?text=${waMsg}" target="_blank" rel="noopener" class="btn btn-whatsapp">تأكيد الطلب عبر واتساب المحل</a>
        `;
        resultBox.classList.remove('hidden');

        state.cart = [];
        state.promo = null;
        saveCart();
        renderCart();
        await loadProducts();
      } catch (err) {
        resultBox.textContent = err.message;
        resultBox.classList.add('error');
        resultBox.classList.remove('hidden');
      }
    });

    document.getElementById('service-booking-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const resultBox = document.getElementById('booking-result');
      resultBox.classList.add('hidden');
      resultBox.classList.remove('error');

      try {
        const payload = {
          customer_name: document.getElementById('bk-name').value.trim(),
          customer_phone: document.getElementById('bk-phone').value.trim(),
          device_brand: document.getElementById('bk-brand').value,
          device_model: document.getElementById('bk-model').value.trim(),
          service_type: document.getElementById('bk-type').value,
          service_name: document.getElementById('bk-service').value,
          issue_description: document.getElementById('bk-issue').value.trim(),
          utm_source: state.utm.utm_source,
          utm_campaign: state.utm.utm_campaign,
        };

        const data = await api('/api/service-bookings', {
          method: 'POST',
          body: JSON.stringify(payload),
        });

        fireAdsConversion(data.booking.estimated_price_yer);

        const wa = state.settings.whatsapp || '967776555159';
        const waMsg = encodeURIComponent(
          `مرحباً توب فون، حجز صيانة/برمجة رقم ${data.booking.ticket_code} لجهاز ${payload.device_brand} ${payload.device_model} (${payload.service_name})`
        );

        resultBox.innerHTML = `
          <strong>تم تسجيل الحجز بنجاح!</strong>
          <p style="margin:0.35rem 0;">رقم التذكرة لمتابعة جهازك: <strong dir="ltr">${escapeHtml(data.booking.ticket_code)}</strong></p>
          <a href="https://wa.me/${wa}?text=${waMsg}" target="_blank" rel="noopener" class="btn btn-whatsapp" style="margin-top:0.4rem;">إرسال التذكرة للواتساب</a>
        `;
        resultBox.classList.remove('hidden');
        e.target.reset();
        populateBookingServices();
      } catch (err) {
        resultBox.textContent = err.message;
        resultBox.classList.add('error');
        resultBox.classList.remove('hidden');
      }
    });

    document.getElementById('track-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const box = document.getElementById('track-result');
      box.classList.add('hidden');
      const code = document.getElementById('track-code').value.trim();
      const phone = document.getElementById('track-phone').value.trim();

      const statusLabels = {
        pending: 'قيد المراجعة والانتظار',
        confirmed: 'تم التأكيد وجاهز للتجهيز',
        preparing: 'جاري التجهيز والتغليف',
        completed: 'مكتمل وتم التسليم',
        cancelled: 'ملغي',
        received: 'تم استلام طلب الصيانة/البرمجة',
        diagnosing: 'جاري فحص الجهاز بالمعمل',
        in_progress: 'جاري العمل على الإصلاح/البرمجة',
        ready: 'الجهاز جاهز للاستلام في توب فون',
        delivered: 'تم التسليم للعميل',
      };

      try {
        const data = await api(
          `/api/track?code=${encodeURIComponent(code)}&phone=${encodeURIComponent(phone)}`
        );
        if (data.type === 'service') {
          const r = data.record;
          box.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.5rem;">
              <strong dir="ltr">${escapeHtml(r.ticket_code)}</strong>
              <span class="status-pill">${escapeHtml(statusLabels[r.status] || r.status)}</span>
            </div>
            <p style="margin:0.5rem 0 0.25rem;">الجهاز: <strong>${escapeHtml(r.device_brand)} ${escapeHtml(r.device_model)}</strong> — ${escapeHtml(r.service_name)}</p>
            <p style="margin:0;color:var(--ink-muted);font-size:0.9rem;">التكلفة التقديرية: ${formatYer(r.estimated_price_yer)} | ملاحظات المركز: ${escapeHtml(r.notes || 'لا توجد ملاحظات')}</p>
          `;
        } else {
          const r = data.record;
          const itemsText = (r.items || [])
            .map((i) => `${i.product_name} (×${i.quantity})`)
            .join('، ');
          box.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.5rem;">
              <strong dir="ltr">${escapeHtml(r.order_code)}</strong>
              <span class="status-pill">${escapeHtml(statusLabels[r.status] || r.status)}</span>
            </div>
            <p style="margin:0.5rem 0 0.25rem;">الأصناف: <strong>${escapeHtml(itemsText)}</strong></p>
            <p style="margin:0;color:var(--ink-muted);font-size:0.9rem;">الإجمالي: ${formatYer(r.total_yer)} | ملاحظات: ${escapeHtml(r.notes || 'في خدمتكم')}</p>
          `;
        }
        box.classList.remove('hidden');
      } catch (err) {
        box.innerHTML = `<span style="color:var(--danger);font-weight:700;">${escapeHtml(err.message)}</span>`;
        box.classList.remove('hidden');
      }
    });

    document.getElementById('contact-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const box = document.getElementById('contact-result');
      box.classList.add('hidden');
      box.classList.remove('error');

      try {
        await api('/api/contact', {
          method: 'POST',
          body: JSON.stringify({
            name: document.getElementById('ct-name').value.trim(),
            phone: document.getElementById('ct-phone').value.trim(),
            subject: document.getElementById('ct-subject').value.trim(),
            message: document.getElementById('ct-message').value.trim(),
          }),
        });
        box.textContent = 'تم إرسال رسالتك بنجاح! سيتواصل معك فريق توب فون قريباً.';
        box.classList.remove('hidden');
        e.target.reset();
      } catch (err) {
        box.textContent = err.message;
        box.classList.add('error');
        box.classList.remove('hidden');
      }
    });
  }

  bindEvents();
  initStore();
})();
