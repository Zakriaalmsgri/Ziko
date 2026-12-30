const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { hashPassword } = require('./auth');

const isPostgres = Boolean(process.env.DATABASE_URL);

function toPgParams(sql) {
  let idx = 0;
  return sql.replace(/\?/g, () => `$${++idx}`);
}

class DbClient {
  constructor() {
    this.mode = isPostgres ? 'postgres' : 'sqlite';
    this.sqlite = null;
    this.pool = null;
    this._sqliteTxQueue = Promise.resolve();
  }

  async init() {
    if (this.mode === 'postgres') {
      const { Pool } = require('pg');
      const useSsl = !/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL);
      this.pool = new Pool({
        connectionString: process.env.DATABASE_URL,
        ssl: useSsl ? { rejectUnauthorized: false } : false,
      });
      await this.pool.query('SELECT 1');
    } else {
      const { DatabaseSync } = require('node:sqlite');
      const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'topphone.db');
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
      this.sqlite = new DatabaseSync(dbPath);
      this.sqlite.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    }
    await this.initSchema();
    await this.seedIfEmpty();
  }

  async all(sql, params = [], client = null) {
    if (this.mode === 'postgres') {
      const runner = client || this.pool;
      const res = await runner.query(toPgParams(sql), params);
      return res.rows;
    }
    const stmt = this.sqlite.prepare(sql);
    return stmt.all(...params).map((r) => ({ ...r }));
  }

  async get(sql, params = [], client = null) {
    if (this.mode === 'postgres') {
      const runner = client || this.pool;
      const res = await runner.query(toPgParams(sql), params);
      return res.rows[0] || null;
    }
    const stmt = this.sqlite.prepare(sql);
    const row = stmt.get(...params);
    return row ? { ...row } : null;
  }

  async run(sql, params = [], client = null) {
    if (this.mode === 'postgres') {
      const runner = client || this.pool;
      const res = await runner.query(toPgParams(sql), params);
      return { changes: res.rowCount || 0 };
    }
    const stmt = this.sqlite.prepare(sql);
    const info = stmt.run(...params);
    return { changes: info.changes || 0, lastInsertRowid: Number(info.lastInsertRowid || 0) };
  }

  async insert(table, data, client = null) {
    const keys = Object.keys(data);
    const values = Object.values(data);
    const placeholders = keys.map(() => '?').join(', ');
    if (this.mode === 'postgres') {
      const sql = `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${placeholders}) RETURNING id`;
      const runner = client || this.pool;
      const res = await runner.query(toPgParams(sql), values);
      return Number(res.rows[0].id);
    }
    const sql = `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${placeholders})`;
    const stmt = this.sqlite.prepare(sql);
    const info = stmt.run(...values);
    return Number(info.lastInsertRowid);
  }

  async transaction(fn) {
    if (this.mode === 'postgres') {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const tx = {
          all: (sql, params) => this.all(sql, params, client),
          get: (sql, params) => this.get(sql, params, client),
          run: (sql, params) => this.run(sql, params, client),
          insert: (table, data) => this.insert(table, data, client),
        };
        const result = await fn(tx);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }

    const runTx = async () => {
      this.sqlite.exec('BEGIN IMMEDIATE');
      try {
        const tx = {
          all: (sql, params) => this.all(sql, params),
          get: (sql, params) => this.get(sql, params),
          run: (sql, params) => this.run(sql, params),
          insert: (table, data) => this.insert(table, data),
        };
        const result = await fn(tx);
        this.sqlite.exec('COMMIT');
        return result;
      } catch (err) {
        this.sqlite.exec('ROLLBACK');
        throw err;
      }
    };

    const next = this._sqliteTxQueue.then(runTx, runTx);
    this._sqliteTxQueue = next.catch(() => {});
    return next;
  }

  async execRaw(sql) {
    if (this.mode === 'postgres') {
      await this.pool.query(sql);
    } else {
      this.sqlite.exec(sql);
    }
  }

  async initSchema() {
    const idCol =
      this.mode === 'postgres' ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
    const tsDefault =
      this.mode === 'postgres' ? 'CURRENT_TIMESTAMP' : "(datetime('now'))";

    const schemaSql = `
      CREATE TABLE IF NOT EXISTS categories (
        id ${idCol},
        slug TEXT UNIQUE NOT NULL,
        name_ar TEXT NOT NULL,
        description_ar TEXT DEFAULT '',
        sort_order INTEGER DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS products (
        id ${idCol},
        category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
        slug TEXT UNIQUE NOT NULL,
        name_ar TEXT NOT NULL,
        brand TEXT NOT NULL,
        condition TEXT NOT NULL DEFAULT 'new',
        storage TEXT DEFAULT '',
        ram TEXT DEFAULT '',
        color_ar TEXT DEFAULT '',
        price_yer INTEGER NOT NULL,
        old_price_yer INTEGER DEFAULT 0,
        stock INTEGER NOT NULL DEFAULT 0,
        warranty_ar TEXT DEFAULT '',
        image_url TEXT DEFAULT '/images/iphone-pro.svg',
        specs_json TEXT DEFAULT '{}',
        description_ar TEXT DEFAULT '',
        featured INTEGER NOT NULL DEFAULT 0,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT DEFAULT ${tsDefault}
      );

      CREATE TABLE IF NOT EXISTS services (
        id ${idCol},
        slug TEXT UNIQUE NOT NULL,
        type TEXT NOT NULL DEFAULT 'repair',
        name_ar TEXT NOT NULL,
        description_ar TEXT DEFAULT '',
        estimated_price_yer INTEGER NOT NULL DEFAULT 0,
        estimated_time_ar TEXT DEFAULT '',
        warranty_ar TEXT DEFAULT '',
        active INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS orders (
        id ${idCol},
        order_code TEXT UNIQUE NOT NULL,
        customer_name TEXT NOT NULL,
        customer_phone TEXT NOT NULL,
        city TEXT NOT NULL DEFAULT 'ذمار',
        address TEXT NOT NULL,
        delivery_method TEXT NOT NULL DEFAULT 'pickup',
        payment_method TEXT NOT NULL DEFAULT 'cash_on_delivery',
        promo_code TEXT DEFAULT '',
        discount_yer INTEGER NOT NULL DEFAULT 0,
        subtotal_yer INTEGER NOT NULL,
        total_yer INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        notes TEXT DEFAULT '',
        utm_source TEXT DEFAULT '',
        utm_campaign TEXT DEFAULT '',
        created_at TEXT DEFAULT ${tsDefault}
      );

      CREATE TABLE IF NOT EXISTS order_items (
        id ${idCol},
        order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
        product_name TEXT NOT NULL,
        unit_price_yer INTEGER NOT NULL,
        quantity INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS service_bookings (
        id ${idCol},
        ticket_code TEXT UNIQUE NOT NULL,
        customer_name TEXT NOT NULL,
        customer_phone TEXT NOT NULL,
        device_brand TEXT NOT NULL,
        device_model TEXT NOT NULL,
        service_type TEXT NOT NULL DEFAULT 'repair',
        service_name TEXT NOT NULL,
        issue_description TEXT DEFAULT '',
        estimated_price_yer INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'received',
        notes TEXT DEFAULT '',
        utm_source TEXT DEFAULT '',
        utm_campaign TEXT DEFAULT '',
        created_at TEXT DEFAULT ${tsDefault}
      );

      CREATE TABLE IF NOT EXISTS promo_codes (
        id ${idCol},
        code TEXT UNIQUE NOT NULL,
        discount_type TEXT NOT NULL DEFAULT 'percent',
        discount_value INTEGER NOT NULL,
        min_order_yer INTEGER NOT NULL DEFAULT 0,
        active INTEGER NOT NULL DEFAULT 1,
        usage_count INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS contact_messages (
        id ${idCol},
        name TEXT NOT NULL,
        phone TEXT NOT NULL,
        subject TEXT DEFAULT '',
        message TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'new',
        created_at TEXT DEFAULT ${tsDefault}
      );

      CREATE TABLE IF NOT EXISTS store_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS admins (
        id ${idCol},
        username TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TEXT DEFAULT ${tsDefault}
      );

      CREATE TABLE IF NOT EXISTS analytics_events (
        id ${idCol},
        event_type TEXT NOT NULL,
        page_path TEXT DEFAULT '/',
        utm_source TEXT DEFAULT '',
        utm_medium TEXT DEFAULT '',
        utm_campaign TEXT DEFAULT '',
        created_at TEXT DEFAULT ${tsDefault}
      );
    `;

    await this.execRaw(schemaSql);
  }

  async seedIfEmpty() {
    const defaultSettings = {
      store_name: 'توب فون',
      store_name_en: 'Top Phone',
      store_tagline: 'جوالات • إكسسوارات • صيانة • برمجة',
      phone: '776555159',
      whatsapp: '967776555159',
      address: 'ذمار - خط رداع - مدخل بيت المحافظ',
      city: 'ذمار',
      working_hours: 'يومياً 8:30 صباحاً - 10:00 مساءً | الجمعة 3:30 عصراً - 10:00 مساءً',
      currency: 'ر.ي',
      exchange_rate_note: 'جميع الأسعار بالريال اليمني — توصيل داخل ذمار والمحافظات واستلام فوري من المحل',
      ga_measurement_id: '',
      google_ads_id: '',
      google_ads_conversion_label: '',
      google_site_verification: '',
      session_secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
    };

    for (const [key, value] of Object.entries(defaultSettings)) {
      const existing = await this.get('SELECT key FROM store_settings WHERE key = ?', [key]);
      if (!existing) {
        await this.run('INSERT INTO store_settings (key, value) VALUES (?, ?)', [key, String(value)]);
      }
    }

    const adminCount = await this.get('SELECT COUNT(*) AS cnt FROM admins');
    if (Number(adminCount.cnt) === 0) {
      const defaultUser = process.env.ADMIN_USERNAME || 'admin';
      const defaultPass = process.env.ADMIN_PASSWORD || 'TopPhone@2026';
      await this.insert('admins', {
        username: defaultUser,
        password_hash: hashPassword(defaultPass),
      });
    }

    const catCount = await this.get('SELECT COUNT(*) AS cnt FROM categories');
    if (Number(catCount.cnt) > 0) return;

    const catIds = {};
    const categories = [
      {
        slug: 'phones-new',
        name_ar: 'هواتف جديدة',
        description_ar: 'أحدث الهواتف الذكية الجديدة بضمان الوكيل وتوب فون',
        sort_order: 1,
      },
      {
        slug: 'phones-used',
        name_ar: 'هواتف مستعملة مضمونة',
        description_ar: 'أجهزة نظيفة مفحوصة بالكامل مع ضمان فحص في توب فون',
        sort_order: 2,
      },
      {
        slug: 'accessories',
        name_ar: 'إكسسوارات وشواحن',
        description_ar: 'شواحن سريعة أصلية، سماعات، باور بانك، وكفرات حماية',
        sort_order: 3,
      },
      {
        slug: 'parts',
        name_ar: 'قطع غيار أصلية',
        description_ar: 'شاشات وبطاريات أصلية مع تركيب احترافي في المركز',
        sort_order: 4,
      },
    ];

    for (const c of categories) {
      catIds[c.slug] = await this.insert('categories', c);
    }

    const products = [
      {
        category_id: catIds['phones-new'],
        slug: 'iphone-15-pro-max-256',
        name_ar: 'آيفون 15 برو ماكس — تيتانيوم طبيعي',
        brand: 'Apple',
        condition: 'new',
        storage: '256GB',
        ram: '8GB',
        color_ar: 'تيتانيوم طبيعي',
        price_yer: 620000,
        old_price_yer: 650000,
        stock: 4,
        warranty_ar: 'ضمان سنة ضد العيوب المصنعية',
        image_url: '/images/iphone-pro.svg',
        specs_json: JSON.stringify({
          الشاشة: '6.7 بوصة Super Retina XDR 120Hz',
          المعالج: 'Apple A17 Pro',
          الكاميرا: '48MP ثلاثية احترافية',
          الشحن: 'USB-C سريع + MagSafe',
          الشبكة: 'يدعم جميع شبكات اليمن 4G/5G',
        }),
        description_ar: 'جهاز آيفون 15 برو ماكس جديد كلياً بتصميم التيتانيوم، شاشة 120 هرتز وكاميرا احترافية، متوفر للاستلام الفوري في توب فون ذمار.',
        featured: 1,
        active: 1,
      },
      {
        category_id: catIds['phones-new'],
        slug: 'samsung-galaxy-s24-ultra-256',
        name_ar: 'سامسونج جالكسي S24 الترا',
        brand: 'Samsung',
        condition: 'new',
        storage: '256GB',
        ram: '12GB',
        color_ar: 'رمادي تيتانيوم',
        price_yer: 540000,
        old_price_yer: 565000,
        stock: 5,
        warranty_ar: 'ضمان سنة شامل البرمجة',
        image_url: '/images/samsung-ultra.svg',
        specs_json: JSON.stringify({
          الشاشة: '6.8 بوصة Dynamic AMOLED 2X',
          المعالج: 'Snapdragon 8 Gen 3',
          الكاميرا: '200MP مع تقريب بصري 5x',
          البطارية: '5000mAh شحن سريع 45W',
          إضافات: 'قلم S-Pen مدمج',
        }),
        description_ar: 'قمة هواتف سامسونج بكاميرا 200 ميجابكسل وقلم S-Pen، مفحوص ومهيأ للعمل بكفاءة تامة على جميع الشبكات المحلية.',
        featured: 1,
        active: 1,
      },
      {
        category_id: catIds['phones-new'],
        slug: 'redmi-note-13-pro-256',
        name_ar: 'شاومي ريدمي نوت 13 برو 5G',
        brand: 'Xiaomi',
        condition: 'new',
        storage: '256GB',
        ram: '8GB',
        color_ar: 'أخضر زمردي',
        price_yer: 148000,
        old_price_yer: 160000,
        stock: 9,
        warranty_ar: 'ضمان 6 أشهر في توب فون',
        image_url: '/images/redmi-pro.svg',
        specs_json: JSON.stringify({
          الشاشة: '6.67 بوصة AMOLED 120Hz',
          الكاميرا: '200MP مثبت بصري OIS',
          البطارية: '5100mAh + شاحن 67W بالعلبة',
          البصمة: 'مدمجة تحت الشاشة',
        }),
        description_ar: 'أفضل قيمة مقابل السعر بشاشة AMOLED 120Hz وكاميرا 200MP مع شاحن 67W سريع أصلي داخل الكرتون.',
        featured: 1,
        active: 1,
      },
      {
        category_id: catIds['phones-used'],
        slug: 'iphone-13-pro-used-256',
        name_ar: 'آيفون 13 برو — مستخدم نظيف كالجديد',
        brand: 'Apple',
        condition: 'used',
        storage: '256GB',
        ram: '6GB',
        color_ar: 'أزرق سييرا',
        price_yer: 295000,
        old_price_yer: 320000,
        stock: 3,
        warranty_ar: 'ضمان فحص واستبدال 30 يوماً',
        image_url: '/images/iphone-used.svg',
        specs_json: JSON.stringify({
          نسبة_البطارية: '91% أصلية بدون تبديل',
          النظافة: '99% بدون خدوش أو صيانة سابقة',
          الشاشة: '120Hz ProMotion أصلية',
          الفحص: 'تم فحصه بـ 25 نقطة فحص في توب فون',
        }),
        description_ar: 'جهاز مستعمل نظيف جداً من الدرجة الأولى، مفحوص بالكامل في معمل توب فون مع ضمان فحص مكتوب لمدة شهر.',
        featured: 1,
        active: 1,
      },
      {
        category_id: catIds['phones-used'],
        slug: 'iphone-14-pro-used-128',
        name_ar: 'آيفون 14 برو — مستخدم مضمون',
        brand: 'Apple',
        condition: 'used',
        storage: '128GB',
        ram: '6GB',
        color_ar: 'أسود فضائي',
        price_yer: 355000,
        old_price_yer: 380000,
        stock: 2,
        warranty_ar: 'ضمان فحص واستبدال 30 يوماً',
        image_url: '/images/iphone-pro.svg',
        specs_json: JSON.stringify({
          نسبة_البطارية: '93% أصلية',
          الشاشة: 'Dynamic Island + 120Hz',
          الكاميرا: '48MP رئيسية',
          الحالة: 'وكالة لم يفتح الجهاز',
        }),
        description_ar: 'آيفون 14 برو بحالة الوكالة مع الجزيرة التفاعلية وكاميرا 48 ميجابكسل، جاهز على يمن موبايل وجميع الشرائح.',
        featured: 0,
        active: 1,
      },
      {
        category_id: catIds['phones-used'],
        slug: 'samsung-a55-5g-used',
        name_ar: 'سامسونج جالكسي A55 5G — شبه جديد',
        brand: 'Samsung',
        condition: 'used',
        storage: '128GB',
        ram: '8GB',
        color_ar: 'كحلي داكن',
        price_yer: 162000,
        old_price_yer: 175000,
        stock: 4,
        warranty_ar: 'ضمان فحص 30 يوماً',
        image_url: '/images/samsung-ultra.svg',
        specs_json: JSON.stringify({
          الشاشة: '6.6 بوصة Super AMOLED 120Hz',
          الهيكل: 'إطار ألمنيوم مقاوم للماء IP67',
          البطارية: '5000mAh ممتازة',
          الحالة: 'استخدام خفيف جداً كالجديد',
        }),
        description_ar: 'جهاز أنيق ومقاوم للماء ببطارية قوية وإطار معدني فخم، مفحوص ومضمون من توب فون.',
        featured: 0,
        active: 1,
      },
      {
        category_id: catIds['accessories'],
        slug: 'anker-gan-65w-charger',
        name_ar: 'شاحن أنكر السريع 65W GaN + كيبل USB-C',
        brand: 'Anker',
        condition: 'accessory',
        storage: '65W',
        ram: '',
        color_ar: 'أبيض',
        price_yer: 16500,
        old_price_yer: 19000,
        stock: 18,
        warranty_ar: 'ضمان استبدال 6 أشهر',
        image_url: '/images/charger-gan.svg',
        specs_json: JSON.stringify({
          القدرة: '65 واط بتقنية GaN الباردة',
          المنافذ: '2x USB-C PD + 1x USB-A',
          الملحقات: 'كيبل USB-C مضفر أصلي 100W',
          التوافق: 'آيفون، سامسونج، شاومي، ولابتوب',
        }),
        description_ar: 'شاحن أنكر الأصلي فائق السرعة والأمان لحماية بطارية هاتفك من تذبذب الكهرباء مع كيبل قماشي مقاوم للقطع.',
        featured: 1,
        active: 1,
      },
      {
        category_id: catIds['accessories'],
        slug: 'airpods-pro-2-usb-c',
        name_ar: 'سماعة AirPods Pro الجيل الثاني (USB-C)',
        brand: 'Apple',
        condition: 'accessory',
        storage: 'USB-C',
        ram: '',
        color_ar: 'أبيض',
        price_yer: 42000,
        old_price_yer: 48000,
        stock: 11,
        warranty_ar: 'ضمان 3 أشهر',
        image_url: '/images/airpods-pro.svg',
        specs_json: JSON.stringify({
          الميزة: 'عزل ضوضاء نشط ANC + شفافية',
          الصوت: 'صوت محيطي عالي النقاء',
          العلبة: 'منفذ شحن USB-C وشحن لاسلكي',
          البطارية: 'حتى 30 ساعة مع العلبة',
        }),
        description_ar: 'سماعة لاسلكية بعزل ضوضاء ممتاز ومكالمات واضحة جداً مع علبة شحن ذكية ومنفذ USB-C.',
        featured: 1,
        active: 1,
      },
      {
        category_id: catIds['accessories'],
        slug: 'anker-powercore-20000',
        name_ar: 'باور بانك أنكر 20,000mAh شحن سريع 30W',
        brand: 'Anker',
        condition: 'accessory',
        storage: '20000mAh',
        ram: '',
        color_ar: 'أسود مطفي',
        price_yer: 22000,
        old_price_yer: 25000,
        stock: 14,
        warranty_ar: 'ضمان 6 أشهر',
        image_url: '/images/powerbank.svg',
        specs_json: JSON.stringify({
          السعة: '20,000 مللي أمبير حقيقية',
          السرعة: '30W PD ثنائي الاتجاه',
          الشاشة: 'شاشة رقمية ذكية لنسبة الشحن',
          المنافذ: 'منفذين شحن سريع',
        }),
        description_ar: 'رفيق السفر والعمل في اليمن — يشحن هاتفك من 3 إلى 4 مرات كاملة بشحن سريع وشاشة رقمية دقيقة.',
        featured: 0,
        active: 1,
      },
      {
        category_id: catIds['parts'],
        slug: 'iphone-oled-original-display',
        name_ar: 'شاشة آيفون أصلية OLED (تشمل التركيب)',
        brand: 'Apple Parts',
        condition: 'new',
        storage: 'OLED',
        ram: '',
        color_ar: 'أسود',
        price_yer: 45000,
        old_price_yer: 52000,
        stock: 12,
        warranty_ar: 'ضمان 3 أشهر على اللمس والألوان',
        image_url: '/images/screen-part.svg',
        specs_json: JSON.stringify({
          النوع: 'شاشة OLED أصلية مع نقل True Tone',
          التركيب: 'شامل التركيب والبرمجة مجاناً بالمركز',
          المدة: 'خلال 30 - 45 دقيقة فقط',
        }),
        description_ar: 'شاشات آيفون أصلية عالية الوضوح مع نقل بيانات True Tone واللاصق المقاوم للرطوبة داخل مركز توب فون ذمار.',
        featured: 0,
        active: 1,
      },
    ];

    const productIds = {};
    for (const p of products) {
      productIds[p.slug] = await this.insert('products', p);
    }

    const services = [
      {
        slug: 'screen-replacement',
        type: 'repair',
        name_ar: 'تبديل شاشات أصلية (آيفون / سامسونج / شاومي)',
        description_ar: 'استبدال الشاشة المكسورة أو التالفة بشاشة أصلية مع نقل بيانات الشاشة (True Tone) وفحص شامل.',
        estimated_price_yer: 15000,
        estimated_time_ar: '30 - 60 دقيقة',
        warranty_ar: 'ضمان 3 أشهر',
        active: 1,
      },
      {
        slug: 'battery-replacement',
        type: 'repair',
        name_ar: 'تغيير بطارية أصلية ومعايرة النسبة',
        description_ar: 'تركيب بطاريات أصلية عالية الكفاءة مع برمجة ومعايرة صحة البطارية بدون رسائل خطأ.',
        estimated_price_yer: 12000,
        estimated_time_ar: '30 دقيقة',
        warranty_ar: 'ضمان 6 أشهر',
        active: 1,
      },
      {
        slug: 'charging-port-ic',
        type: 'repair',
        name_ar: 'إصلاح مدخل الشحن وآيسي الشحن والباور',
        description_ar: 'لحام ميكروسكوبي دقيق لمداخل الشحن Type-C و Lightning ومعالجة أعطال آيسيهات الشحن.',
        estimated_price_yer: 8000,
        estimated_time_ar: 'ساعة - ساعتان',
        warranty_ar: 'ضمان شهرين',
        active: 1,
      },
      {
        slug: 'board-microscope-repair',
        type: 'repair',
        name_ar: 'صيانة البورد والأعطال المائية بالميكروسكوب',
        description_ar: 'فحص الشورت وتنظيف الأجهزة المتعرضة للسوائل وإصلاح مسارات اللوحة الأم بدقة عالية.',
        estimated_price_yer: 10000,
        estimated_time_ar: '3 - 5 ساعات',
        warranty_ar: 'ضمان شهر على العطل',
        active: 1,
      },
      {
        slug: 'firmware-flashing',
        type: 'software',
        name_ar: 'تفليش وتحديث النظام الرسمي وحل التعليق',
        description_ar: 'تنزيل أحدث الرومات الرسمية لأجهزة أندرويد وآيفون وحل مشاكل التوقف على الشعار بدون فقدان البيانات إن أمكن.',
        estimated_price_yer: 4000,
        estimated_time_ar: '30 - 45 دقيقة',
        warranty_ar: 'ضمان استقرار النظام',
        active: 1,
      },
      {
        slug: 'yemen-network-unlock',
        type: 'software',
        name_ar: 'فك شفرات الشبكة وضبط شرائح اليمن (4G/CDMA)',
        description_ar: 'تفعيل وتشغيل الشبكات اليمنية (يمن موبايل، سبأفون، يو، واي) وضبط نقاط الوصول والأبراج.',
        estimated_price_yer: 5000,
        estimated_time_ar: '20 - 40 دقيقة',
        warranty_ar: 'ضمان ثبات الشبكة',
        active: 1,
      },
      {
        slug: 'frp-account-unlock',
        type: 'software',
        name_ar: 'حل مشاكل الحسابات المقفلة (FRP / Mi Account)',
        description_ar: 'معالجة وتخطي قفل حساب قوقل وشاومي بعد الفورمات للأجهزة المملوكة للعميل بشكل نظامي.',
        estimated_price_yer: 5000,
        estimated_time_ar: '30 - 60 دقيقة',
        warranty_ar: 'فحص فوري عند الاستلام',
        active: 1,
      },
      {
        slug: 'arabization-imei-recovery',
        type: 'software',
        name_ar: 'تعريب الأنظمة وإصلاح الـ IMEI واستعادة البيانات',
        description_ar: 'تعريب كامل للأجهزة الواردة، إصلاح فقدان الشبكة والـ Baseband، واستعادة الصور وجهات الاتصال.',
        estimated_price_yer: 6000,
        estimated_time_ar: 'ساعة واحدة',
        warranty_ar: 'ضمان كامل على العمل',
        active: 1,
      },
    ];

    for (const s of services) {
      await this.insert('services', s);
    }

    await this.insert('promo_codes', {
      code: 'TOP10',
      discount_type: 'percent',
      discount_value: 10,
      min_order_yer: 10000,
      active: 1,
      usage_count: 0,
    });
    await this.insert('promo_codes', {
      code: 'DHAMAR5000',
      discount_type: 'fixed',
      discount_value: 5000,
      min_order_yer: 50000,
      active: 1,
      usage_count: 0,
    });

    // Sample order and repair ticket for instant tracking demonstration
    const sampleOrderId = await this.insert('orders', {
      order_code: 'TP-2026-1001',
      customer_name: 'عميل تجريبي',
      customer_phone: '770000000',
      city: 'ذمار',
      address: 'شارع صنعاء تعز',
      delivery_method: 'pickup',
      payment_method: 'store_pickup',
      promo_code: '',
      discount_yer: 0,
      subtotal_yer: 16500,
      total_yer: 16500,
      status: 'confirmed',
      notes: 'جاهز للاستلام من فرع ذمار - خط رداع',
      utm_source: 'google',
      utm_campaign: 'topphone_dhamar_search',
    });

    await this.insert('order_items', {
      order_id: sampleOrderId,
      product_id: productIds['anker-gan-65w-charger'],
      product_name: 'شاحن أنكر السريع 65W GaN + كيبل USB-C',
      unit_price_yer: 16500,
      quantity: 1,
    });

    await this.insert('service_bookings', {
      ticket_code: 'SRV-2026-101',
      customer_name: 'عميل تجريبي',
      customer_phone: '770000000',
      device_brand: 'Samsung',
      device_model: 'Galaxy S23 Ultra',
      service_type: 'software',
      service_name: 'فك شفرات الشبكة وضبط شرائح اليمن (4G/CDMA)',
      issue_description: 'تفعيل 4G يمن موبايل وضبط الشبكة',
      estimated_price_yer: 5000,
      status: 'ready',
      notes: 'تم تفعيل الشبكة بنجاح والجهاز جاهز للاستلام',
      utm_source: 'google',
      utm_campaign: 'topphone_repair_dhamar',
    });
  }
}

const db = new DbClient();
module.exports = db;
