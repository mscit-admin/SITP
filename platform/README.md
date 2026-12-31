# منصة إدارة المشاريع البرمجية · Software Projects Platform

المنتج الجديد متعدد المشاريع، مبني من الصفر بجانب النظام السابق (بقية هذا المستودع) ومستقل عنه: لا يستورد كوده ولا يشاركه قاعدة البيانات.
الاسم الداخلي `pmp`.

**المرحلة الحالية: م٣ (العرض)**

- م١: المشاريع المعزولة، عضوية المشروع وأدواره، الهيكل (مجموعات ← مكوّنات ← مهام) مع النسب الموزونة، الملاحظات، الدخول و2FA، المستخدمون، وسجل التدقيق.
- م٢: المسؤول عن المهمة والمواعيد، تقويم العمل، المعالم، منحنى S والتوقّع، والتنبيهات داخل النظام.
- م٣: لوحة كانبان، ومخطط Gantt، والاعتماديات بين المهام، والجهد المقدّر.
- بعدها: إدارة المنصة (0.4)، وأعمدة اللوحة المخصصة (0.5)، وتفاصيل المهمة (0.6).

| | |
|---|---|
| [دليل التثبيت](docs/install-ar.md) | تثبيت على خادم جديد، التحديث، النسخ الاحتياطي |
| [دليل المستخدم](docs/user-guide-ar.md) | الاستخدام اليومي حسب الدور |
| [CHANGELOG](CHANGELOG.md) | ما تغيّر، وما لم يُبنَ بعد |

## البنية

```
backend/   Node.js + Express 5 + PostgreSQL
  src/middleware/scope.js   بوابة الوصول الوحيدة لبيانات المشاريع
  src/services/access.js    الأدوار والصلاحيات
  src/services/schedule.js  حالات المواعيد والمنحنى والتوقّع (دوال بحتة على أيام العمل)
  src/services/board.js     أعمدة اللوحة وما يعنيه النقل بينها
  src/services/plan.js      الاعتماديات وبيانات اللوحة وGantt
  src/services/structure.js كل استعلامات الهيكل والمهام والملاحظات
  src/db/migrations/        ترحيلات للأمام فقط، تعمل عند الإقلاع
frontend/  React 19 + Vite، عربي RTL افتراضي
deploy/    معالج التنصيب install.sh، وsystemd وnginx
```

## قواعد لا تُكسر

1. **العزل بين المشاريع:** أي مسار يخص مشروعًا يوضع تحت `/api/projects/:projectId` خلف `projectScope`، ويأخذ `project_id` من `req.scope` فقط. من ليس عضوًا يحصل على 404 نفسها كأن المشروع غير موجود. قاعدة البيانات تفرض العزل أيضًا بمفاتيح أجنبية مركبة `(project_id, id)`. أضف كل مسار جديد إلى `backend/test/isolation.test.js`.
2. **كل تغيير يُسجَّل** في سجل التدقيق داخل المعاملة نفسها.
3. **لا حذف:** أرشفة واستعادة.
4. **كل نص بلغتين** في `frontend/src/i18n/messages.js` (وصفحات الإدارة في `i18n/admin/`)، وكل رمز خطأ له `err_<code>` (يفحصها الاختبار).

لإضافة مؤسسات (SaaS) لاحقًا: جدول `organizations` و`projects.organization_id`، ثم توسيع `projectScope` وقائمة المشاريع. ما تحت المشروع لا يتغير.

## التطوير

يلزم Node.js 22.12+ وPostgreSQL.

```bash
cd platform/backend && npm ci && cp .env.example .env
```

اضبط في `.env`: `NODE_ENV=development` و`COOKIE_SECURE=false` و`APP_SECRET` وبيانات قاعدة البيانات، ثم:

```bash
npm run create-admin -- admin "مدير النظام" && npm run dev
```

```bash
cd platform/frontend && npm ci && npm run dev
```

الواجهة على http://localhost:5174.

الاختبارات تنشئ قواعد بيانات مؤقتة خاصة بها وتحذفها، فيحتاج المستخدم صلاحية `CREATEDB`:

```bash
cd platform/backend && TEST_DATABASE_URL=postgres://user:password@127.0.0.1/postgres npm test
```
