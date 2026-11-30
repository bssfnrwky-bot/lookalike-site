const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const sqlite3 = require('sqlite3').verbose();

const app = express();
const PORT = process.env.PORT || 3000;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data.db');

const dbDir = path.dirname(DB_PATH);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

const db = new sqlite3.Database(DB_PATH);

db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      carrier TEXT NOT NULL,
      phone TEXT NOT NULL,
      similar_name TEXT NOT NULL,
      similar_phone TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `);
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const MALE_NAMES = [
  'أحمد', 'علي', 'حسين', 'مصطفى', 'حيدر', 'محمد', 'كرار', 'عباس', 'يوسف', 'عمر',
  'مرتضى', 'باقر', 'رضا', 'سجاد', 'ياسر', 'حسن', 'زيد', 'أمير', 'منتظر', 'عبدالله',
  'مهند', 'عمار', 'بلال', 'طارق', 'وسام', 'سيف', 'قاسم', 'جعفر', 'كاظم', 'ليث'
];

const FEMALE_NAMES = [
  'زينب', 'نور', 'مريم', 'آسية', 'زهراء', 'فاطمة', 'سارة', 'هدى', 'رقية', 'ضحى',
  'ميس', 'إيمان', 'تبارك', 'حوراء', 'بتول', 'عائشة', 'ملاك', 'شهد', 'آية', 'دعاء',
  'نبأ', 'غدير', 'رغد', 'سجى', 'هبة', 'أبرار', 'نرجس', 'صفا', 'مروة', 'بنين'
];

function normalizeArabicName(str) {
  return str
    .trim()
    .split(/\s+/)[0]
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي');
}

function detectGender(fullName) {
  const first = normalizeArabicName(fullName);
  const normMale = new Set(MALE_NAMES.map(n => normalizeArabicName(n)));
  const normFemale = new Set(FEMALE_NAMES.map(n => normalizeArabicName(n)));

  if (normFemale.has(first)) return 'female';
  if (normMale.has(first)) return 'male';

  const maleExceptions = new Set([
    'حمزة', 'أسامة', 'اسامة', 'قتيبة', 'حذيفة', 'طلحة', 'معاوية',
    'عبيدة', 'عكرمة', 'علاء', 'بهاء', 'ضياء', 'صفاء', 'وفاء'
  ]);
  if (maleExceptions.has(first)) return 'male';
  if (first.endsWith('ة') || first.endsWith('اء')) return 'female';
  return 'male';
}

const PHONE_RE = /^07[789]\d{8}$/;
const NAME_RE = /^[\u0621-\u064A]+(?: [\u0621-\u064A]+){0,4}$/;
const rnd = (n) => crypto.randomInt(n);

function carrierFromPhone(phone) {
  return phone.startsWith('077') ? 'asiacell' : 'zain';
}

function makeSimilar(phone, ownName) {
  const carrier = carrierFromPhone(phone);
  const chars = phone.split('');
  const minPos = carrier === 'asiacell' ? 3 : 2;
  const pos = minPos + rnd(11 - minPos);

  let nextDigit;
  if (pos === 2) {
    nextDigit = chars[2] === '8' ? '9' : '8';
  } else {
    do {
      nextDigit = String(rnd(10));
    } while (nextDigit === chars[pos]);
  }

  chars[pos] = nextDigit;
  const similarPhone = chars.join('');

  const gender = detectGender(ownName);
  const pool = gender === 'male' ? FEMALE_NAMES : MALE_NAMES;
  const similarName = pool[rnd(pool.length)];

  return { similarName, similarPhone, carrier };
}

app.post('/api/submit', (req, res) => {
  const fullName = String(req.body.fullName || '').trim();
  const carrier = String(req.body.carrier || '').trim();
  const phone = String(req.body.phone || '').trim();

  if (!NAME_RE.test(fullName)) {
    return res.status(400).json({ error: 'يرجى إدخال الاسم الكامل باللغة العربية بشكل صحيح.' });
  }

  if (!['asiacell', 'zain'].includes(carrier)) {
    return res.status(400).json({ error: 'يرجى اختيار شركة الاتصال (آسياسيل أو زين).' });
  }

  if (!PHONE_RE.test(phone)) {
    return res.status(400).json({ error: 'يرجى إدخال رقم هاتف عراقي صحيح من 11 رقماً يبدأ بـ 077 أو 078 أو 079.' });
  }

  const detectedCarrier = carrierFromPhone(phone);
  if (carrier !== detectedCarrier) {
    return res.status(400).json({
      error: carrier === 'asiacell'
        ? 'رقم آسياسيل يجب أن يبدأ بـ 077.'
        : 'رقم زين يجب أن يبدأ بـ 078 أو 079.'
    });
  }

  const { similarName, similarPhone } = makeSimilar(phone, fullName);
  const createdAt = new Date().toISOString();

  db.run(
    `INSERT INTO submissions (full_name, carrier, phone, similar_name, similar_phone, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [fullName, carrier, phone, similarName, similarPhone, createdAt],
    function (err) {
      if (err) {
        return res.status(500).json({ error: 'حدث خطأ أثناء حفظ البيانات.' });
      }
      return res.json({
        id: this.lastID,
        fullName,
        carrier,
        phone,
        similarName,
        similarPhone,
        createdAt
      });
    }
  );
});

app.get('/api/records', (req, res) => {
  db.all(
    `SELECT id, full_name, carrier, phone, similar_name, similar_phone, created_at
     FROM submissions
     ORDER BY id DESC`,
    [],
    (err, rows) => {
      if (err) {
        return res.status(500).json({ error: 'تعذر قراءة السجل من قاعدة البيانات.' });
      }
      return res.json({ records: rows });
    }
  );
});

app.delete('/api/records/:id', (req, res) => {
  const recordId = Number(req.params.id);
  db.run(`DELETE FROM submissions WHERE id = ?`, [recordId], function (err) {
    if (err) {
      return res.status(500).json({ error: 'تعذر حذف السجل.' });
    }
    return res.json({ deleted: this.changes > 0 });
  });
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
