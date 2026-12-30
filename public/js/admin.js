(function () {
  let categories = [];
  let products = [];

  function escapeHtml(val = '') {
    return String(val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatYer(n) {
    return `${Number(n || 0).toLocaleString('en-US')} ر.ي`;
  }

  function toast(msg) {
    const el = document.getElementById('admin-toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add('hidden'), 2600);
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'فشل الطلب');
    return data;
  }

  async function checkSession() {
    try {
      const res = await api('/api/admin/session');
      if (res.authenticated && res.admin) {
        await showAdminApp(res.admin);
      } else {
        document.getElementById('login-view').classList.remove('hidden');
        document.getElementById('admin-app').classList.add('hidden');
      }
    } catch {
      document.getElementById('login-view').classList.remove('hidden');
      document.getElementById('admin-app').classList.add('hidden');
    }
  }

  async function showAdminApp(admin) {
    document.getElementById('login-view').classList.add('hidden');
    document.getElementById('admin-app').classList.remove('hidden');
    document.getElementById('admin-username').textContent = admin.username;
    populateGoogleAdsKitLinks();
    await Promise.all([
      loadOverview(),
      loadProducts(),
      loadOrders(),
      loadBookings(),
      loadPromosAndMessages(),
      loadSettings(),
    ]);
  }

  function populateGoogleAdsKitLinks() {
    const origin = window.location.origin;
    document.getElementById('sitemap-url-preview').textContent = `${origin}/sitemap.xml`;
    document.getElementById('robots-url-preview').textContent = `${origin}/robots.txt`;
    document.getElementById('ad-url-sales').textContent =
      `${origin}/?utm_source=google&utm_medium=cpc&utm_campaign=topphone_sales_dhamar`;
    document.getElementById('ad-url-repair').textContent =
      `${origin}/?utm_source=google&utm_medium=cpc&utm_campaign=topphone_repair_dhamar#services`;
  }

  async function loadOverview() {
    const data = await api('/api/admin/overview');
    const s = data.stats;
    document.getElementById('kpi-grid').innerHTML = `
      <div class="kpi-card"><span>إجمالي المبيعات</span><strong>${formatYer(s.total_sales_yer)}</strong></div>
      <div class="kpi-card"><span>إجمالي الطلبات</span><strong>${s.total_orders} (قيد الانتظار: ${s.pending_orders})</strong></div>
      <div class="kpi-card"><span>تذاكر الصيانة والبرمجة</span><strong>${s.total_bookings} (نشط: ${s.active_bookings})</strong></div>
      <div class="kpi-card"><span>المنتجات والمخزون</span><strong>${s.total_products} منتج / ${s.total_stock} قطعة</strong></div>
      <div class="kpi-card"><span>رسائل جديدة</span><strong>${s.unread_messages}</strong></div>
    `;

    const tbody = document.getElementById('campaigns-tbody');
    tbody.innerHTML =
      data.campaigns.length === 0
        ? '<tr><td colspan="4">لا توجد زيارات مسجلة بعد.</td></tr>'
        : data.campaigns
            .map(
              (c) => `
        <tr>
          <td>${escapeHtml(c.source)}</td>
          <td>${escapeHtml(c.campaign)}</td>
          <td>${c.events_count}</td>
          <td><strong>${c.conversions}</strong></td>
        </tr>`
            )
            .join('');
  }

  async function loadProducts() {
    const data = await api('/api/admin/products');
    categories = data.categories || [];
    products = data.products || [];

    const catSelect = document.getElementById('prd-category');
    catSelect.innerHTML = categories
      .map((c) => `<option value="${c.id}">${escapeHtml(c.name_ar)}</option>`)
      .join('');

    const tbody = document.getElementById('products-tbody');
    tbody.innerHTML = products
      .map(
        (p) => `
      <tr>
        <td><strong>${escapeHtml(p.name_ar)}</strong><br><small style="color:var(--ink-muted)">${escapeHtml(p.brand)} ${escapeHtml(p.storage)}</small></td>
        <td>${escapeHtml(p.category_name)}</td>
        <td>${formatYer(p.price_yer)}</td>
        <td>${p.stock}</td>
        <td><span class="badge">${p.active ? 'نشط' : 'مخفي'}</span></td>
        <td style="display:flex;gap:0.4rem;">
          <button type="button" class="btn btn-secondary btn-sm" data-edit-prd="${p.id}">تعديل</button>
          <button type="button" class="btn btn-danger btn-sm" data-del-prd="${p.id}">حذف</button>
        </td>
      </tr>`
      )
      .join('');

    tbody.querySelectorAll('[data-edit-prd]').forEach((btn) => {
      btn.addEventListener('click', () => openProductEdit(Number(btn.dataset.editPrd)));
    });
    tbody.querySelectorAll('[data-del-prd]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('هل تريد حذف هذا المنتج نهائياً؟')) return;
        await api(`/api/admin/products/${btn.dataset.delPrd}`, { method: 'DELETE' });
        toast('تم حذف المنتج');
        await Promise.all([loadProducts(), loadOverview()]);
      });
    });
  }

  function openProductEdit(id) {
    const p = products.find((x) => Number(x.id) === id);
    if (!p) return;
    document.getElementById('product-form-title').textContent = `تعديل: ${p.name_ar}`;
    document.getElementById('prd-id').value = p.id;
    document.getElementById('prd-name').value = p.name_ar;
    document.getElementById('prd-category').value = p.category_id;
    document.getElementById('prd-brand').value = p.brand;
    document.getElementById('prd-condition').value = p.condition;
    document.getElementById('prd-price').value = p.price_yer;
    document.getElementById('prd-old-price').value = p.old_price_yer || 0;
    document.getElementById('prd-stock').value = p.stock;
    document.getElementById('prd-storage').value = p.storage || '';
    document.getElementById('prd-color').value = p.color_ar || '';
    document.getElementById('prd-warranty').value = p.warranty_ar || '';
    document.getElementById('prd-image').value = p.image_url || '/images/iphone-pro.svg';
    document.getElementById('prd-featured').value = p.featured ? '1' : '0';
    document.getElementById('prd-desc').value = p.description_ar || '';
    document.getElementById('product-form-card').classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function loadOrders() {
    const data = await api('/api/admin/orders');
    const tbody = document.getElementById('orders-tbody');
    const statuses = [
      ['pending', 'قيد الانتظار'],
      ['confirmed', 'مؤكد'],
      ['preparing', 'جاري التجهيز'],
      ['completed', 'مكتمل'],
      ['cancelled', 'ملغي'],
    ];

    tbody.innerHTML =
      data.orders.length === 0
        ? '<tr><td colspan="6">لا توجد طلبات بعد.</td></tr>'
        : data.orders
            .map((o) => {
              const itemsStr = (o.items || [])
                .map((i) => `${escapeHtml(i.product_name)} ×${i.quantity}`)
                .join('<br>');
              return `
          <tr>
            <td><strong dir="ltr">${escapeHtml(o.order_code)}</strong><br><small>${escapeHtml(o.utm_source || 'مباشر')}</small></td>
            <td>
              <strong>${escapeHtml(o.customer_name)}</strong><br>
              <a href="https://wa.me/967${escapeHtml(o.customer_phone)}" target="_blank" dir="ltr">${escapeHtml(o.customer_phone)}</a><br>
              <small>${escapeHtml(o.city)} — ${escapeHtml(o.address)}</small>
            </td>
            <td>${itemsStr}</td>
            <td><strong>${formatYer(o.total_yer)}</strong></td>
            <td>
              <select id="ord-st-${o.id}" style="margin-bottom:0.35rem;">
                ${statuses.map(([val, lbl]) => `<option value="${val}" ${o.status === val ? 'selected' : ''}>${lbl}</option>`).join('')}
              </select>
              <input type="text" id="ord-note-${o.id}" value="${escapeHtml(o.notes || '')}" placeholder="ملاحظة للعميل">
            </td>
            <td><button type="button" class="btn btn-primary btn-sm" data-save-order="${o.id}">حفظ</button></td>
          </tr>`;
            })
            .join('');

    tbody.querySelectorAll('[data-save-order]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.saveOrder;
        await api(`/api/admin/orders/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: document.getElementById(`ord-st-${id}`).value,
            notes: document.getElementById(`ord-note-${id}`).value,
          }),
        });
        toast('تم تحديث الطلب');
        loadOverview();
      });
    });
  }

  async function loadBookings() {
    const data = await api('/api/admin/bookings');
    const tbody = document.getElementById('bookings-tbody');
    const statuses = [
      ['received', 'تم الاستلام'],
      ['diagnosing', 'قيد الفحص'],
      ['in_progress', 'جاري العمل'],
      ['ready', 'جاهز للاستلام'],
      ['delivered', 'تم التسليم'],
    ];

    tbody.innerHTML =
      data.bookings.length === 0
        ? '<tr><td colspan="6">لا توجد تذاكر صيانة بعد.</td></tr>'
        : data.bookings
            .map(
              (b) => `
        <tr>
          <td><strong dir="ltr">${escapeHtml(b.ticket_code)}</strong><br><span class="badge">${b.service_type === 'software' ? 'برمجة' : 'صيانة'}</span></td>
          <td>
            <strong>${escapeHtml(b.customer_name)}</strong><br>
            <a href="https://wa.me/967${escapeHtml(b.customer_phone)}?text=${encodeURIComponent(`مرحباً ${b.customer_name}، تحديث من توب فون حول تذكرة ${b.ticket_code} لجهاز ${b.device_model}`)}" target="_blank" dir="ltr">${escapeHtml(b.customer_phone)}</a>
          </td>
          <td>
            <strong>${escapeHtml(b.device_brand)} ${escapeHtml(b.device_model)}</strong><br>
            <small>${escapeHtml(b.service_name)}</small><br>
            <small style="color:var(--ink-muted)">${escapeHtml(b.issue_description || '')}</small>
          </td>
          <td><input type="number" id="bk-price-${b.id}" value="${b.estimated_price_yer}" style="width:110px;"></td>
          <td>
            <select id="bk-st-${b.id}" style="margin-bottom:0.35rem;">
              ${statuses.map(([val, lbl]) => `<option value="${val}" ${b.status === val ? 'selected' : ''}>${lbl}</option>`).join('')}
            </select>
            <input type="text" id="bk-note-${b.id}" value="${escapeHtml(b.notes || '')}" placeholder="ملاحظة الفحص">
          </td>
          <td><button type="button" class="btn btn-primary btn-sm" data-save-bk="${b.id}">حفظ</button></td>
        </tr>`
            )
            .join('');

    tbody.querySelectorAll('[data-save-bk]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.saveBk;
        await api(`/api/admin/bookings/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: document.getElementById(`bk-st-${id}`).value,
            estimated_price_yer: Number(document.getElementById(`bk-price-${id}`).value),
            notes: document.getElementById(`bk-note-${id}`).value,
          }),
        });
        toast('تم تحديث تذكرة الصيانة');
        loadOverview();
      });
    });
  }

  async function loadPromosAndMessages() {
    const [promosData, msgsData] = await Promise.all([
      api('/api/admin/promos'),
      api('/api/admin/messages'),
    ]);

    const pBody = document.getElementById('promos-tbody');
    pBody.innerHTML = promosData.promos
      .map(
        (p) => `
      <tr>
        <td><strong>${escapeHtml(p.code)}</strong></td>
        <td>${p.discount_type === 'percent' ? `${p.discount_value}%` : formatYer(p.discount_value)}</td>
        <td>${formatYer(p.min_order_yer)}</td>
        <td>${p.usage_count}</td>
        <td><span class="badge">${p.active ? 'مفعل' : 'متوقف'}</span></td>
        <td style="display:flex;gap:0.4rem;">
          <button type="button" class="btn btn-secondary btn-sm" data-toggle-promo="${p.id}" data-next="${p.active ? 0 : 1}">${p.active ? 'إيقاف' : 'تفعيل'}</button>
          <button type="button" class="btn btn-danger btn-sm" data-del-promo="${p.id}">حذف</button>
        </td>
      </tr>`
      )
      .join('');

    pBody.querySelectorAll('[data-toggle-promo]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await api(`/api/admin/promos/${btn.dataset.togglePromo}`, {
          method: 'PATCH',
          body: JSON.stringify({ active: Number(btn.dataset.next) === 1 }),
        });
        toast('تم تحديث الكود');
        loadPromosAndMessages();
      });
    });
    pBody.querySelectorAll('[data-del-promo]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await api(`/api/admin/promos/${btn.dataset.delPromo}`, { method: 'DELETE' });
        toast('تم حذف الكود');
        loadPromosAndMessages();
      });
    });

    const mBody = document.getElementById('messages-tbody');
    mBody.innerHTML =
      msgsData.messages.length === 0
        ? '<tr><td colspan="5">لا توجد رسائل بعد.</td></tr>'
        : msgsData.messages
            .map(
              (m) => `
      <tr>
        <td><strong>${escapeHtml(m.name)}</strong><br><a href="https://wa.me/967${escapeHtml(m.phone)}" target="_blank" dir="ltr">${escapeHtml(m.phone)}</a></td>
        <td>${escapeHtml(m.subject || 'استفسار عام')}</td>
        <td>${escapeHtml(m.message)}</td>
        <td><span class="badge">${m.status === 'new' ? 'جديدة' : 'تمت المتابعة'}</span></td>
        <td><button type="button" class="btn btn-secondary btn-sm" data-mark-msg="${m.id}">تم التواصل</button></td>
      </tr>`
            )
            .join('');

    mBody.querySelectorAll('[data-mark-msg]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await api(`/api/admin/messages/${btn.dataset.markMsg}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'handled' }),
        });
        toast('تم تحديث حالة الرسالة');
        await Promise.all([loadPromosAndMessages(), loadOverview()]);
      });
    });
  }

  async function loadSettings() {
    const data = await api('/api/admin/settings');
    const s = data.settings || {};
    document.getElementById('st-name').value = s.store_name || '';
    document.getElementById('st-phone').value = s.phone || '';
    document.getElementById('st-whatsapp').value = s.whatsapp || '';
    document.getElementById('st-address').value = s.address || '';
    document.getElementById('st-hours').value = s.working_hours || '';
    document.getElementById('st-gsc').value = s.google_site_verification || '';
    document.getElementById('st-ga').value = s.ga_measurement_id || '';
    document.getElementById('st-ads').value = s.google_ads_id || '';
    document.getElementById('st-ads-label').value = s.google_ads_conversion_label || '';
  }

  function bindEvents() {
    document.getElementById('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('login-error');
      errBox.classList.add('hidden');
      try {
        const res = await api('/api/admin/login', {
          method: 'POST',
          body: JSON.stringify({
            username: document.getElementById('login-user').value.trim(),
            password: document.getElementById('login-pass').value,
          }),
        });
        await showAdminApp(res.admin);
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove('hidden');
      }
    });

    document.getElementById('logout-btn').addEventListener('click', async () => {
      await api('/api/admin/logout', { method: 'POST' });
      window.location.reload();
    });

    document.querySelectorAll('#admin-nav .nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#admin-nav .nav-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
        document.getElementById(`tab-${btn.dataset.tab}`).classList.remove('hidden');
        document.getElementById('tab-title').textContent = btn.textContent;
      });
    });

    document.getElementById('new-product-btn').addEventListener('click', () => {
      document.getElementById('product-form').reset();
      document.getElementById('prd-id').value = '';
      document.getElementById('product-form-title').textContent = 'إضافة منتج جديد';
      document.getElementById('product-form-card').classList.remove('hidden');
    });

    document.getElementById('cancel-product-btn').addEventListener('click', () => {
      document.getElementById('product-form-card').classList.add('hidden');
    });

    document.getElementById('product-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('prd-id').value;
      const payload = {
        name_ar: document.getElementById('prd-name').value.trim(),
        category_id: Number(document.getElementById('prd-category').value),
        brand: document.getElementById('prd-brand').value.trim(),
        condition: document.getElementById('prd-condition').value,
        price_yer: Number(document.getElementById('prd-price').value),
        old_price_yer: Number(document.getElementById('prd-old-price').value || 0),
        stock: Number(document.getElementById('prd-stock').value || 0),
        storage: document.getElementById('prd-storage').value.trim(),
        color_ar: document.getElementById('prd-color').value.trim(),
        warranty_ar: document.getElementById('prd-warranty').value.trim(),
        image_url: document.getElementById('prd-image').value,
        featured: Number(document.getElementById('prd-featured').value) === 1,
        description_ar: document.getElementById('prd-desc').value.trim(),
      };
      if (id) {
        await api(`/api/admin/products/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast('تم تعديل المنتج بنجاح');
      } else {
        await api('/api/admin/products', { method: 'POST', body: JSON.stringify(payload) });
        toast('تمت إضافة المنتج بنجاح');
      }
      document.getElementById('product-form-card').classList.add('hidden');
      await Promise.all([loadProducts(), loadOverview()]);
    });

    document.getElementById('promo-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/admin/promos', {
          method: 'POST',
          body: JSON.stringify({
            code: document.getElementById('pr-code').value.trim(),
            discount_type: document.getElementById('pr-type').value,
            discount_value: Number(document.getElementById('pr-val').value),
            min_order_yer: Number(document.getElementById('pr-min').value || 0),
          }),
        });
        toast('تم إنشاء كود الخصم');
        e.target.reset();
        loadPromosAndMessages();
      } catch (err) {
        toast(err.message);
      }
    });

    document.getElementById('settings-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      await api('/api/admin/settings', {
        method: 'PUT',
        body: JSON.stringify({
          store_name: document.getElementById('st-name').value.trim(),
          phone: document.getElementById('st-phone').value.trim(),
          whatsapp: document.getElementById('st-whatsapp').value.trim(),
          address: document.getElementById('st-address').value.trim(),
          working_hours: document.getElementById('st-hours').value.trim(),
          google_site_verification: document.getElementById('st-gsc').value.trim(),
          ga_measurement_id: document.getElementById('st-ga').value.trim(),
          google_ads_id: document.getElementById('st-ads').value.trim(),
          google_ads_conversion_label: document.getElementById('st-ads-label').value.trim(),
        }),
      });
      toast('تم حفظ إعدادات المتجر وقوقل');
    });

    document.getElementById('password-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/admin/password', {
          method: 'POST',
          body: JSON.stringify({
            current_password: document.getElementById('pw-current').value,
            new_password: document.getElementById('pw-new').value,
          }),
        });
        toast('تم تغيير كلمة المرور بنجاح');
        e.target.reset();
      } catch (err) {
        toast(err.message);
      }
    });

    document.querySelectorAll('.copy-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const target = document.getElementById(btn.dataset.copyTarget);
        if (!target) return;
        await navigator.clipboard.writeText(target.textContent.trim());
        toast('تم النسخ للحافظة');
      });
    });
  }

  bindEvents();
  checkSession();
})();
