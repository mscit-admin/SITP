# دليل التثبيت

لخادم جديد بنظام Ubuntu 24.04. المسارات: الكود في `/opt/pmp`، والإعدادات في `/etc/pmp`. نفّذ الأوامر بصلاحية root من جذر المستودع.

## 1. المتطلبات

Node.js 22.12 أو أحدث (من [NodeSource](https://github.com/nodesource/distributions)؛ نسخة Ubuntu 24.04 المدمجة أقدم من المطلوب)، ثم:

```bash
apt-get install -y postgresql nginx rsync
```

```bash
node --version
```

## 2. قاعدة البيانات

سيُطلب منك إدخال كلمة مرور لمستخدم القاعدة. احفظها للخطوة 4.

```bash
sudo -u postgres createuser --pwprompt pmp
```

```bash
sudo -u postgres createdb --owner=pmp --encoding=UTF8 --template=template0 pmp
```

## 3. الكود

```bash
useradd --system --home-dir /opt/pmp --shell /usr/sbin/nologin pmp
```

```bash
mkdir -p /opt/pmp /etc/pmp && rsync -a --delete --exclude node_modules --exclude dist --exclude .env platform/ /opt/pmp/
```

```bash
cd /opt/pmp/backend && npm ci --omit=dev && cd ../frontend && npm ci && npm run build
```

## 4. الإعدادات

```bash
install -m 640 -o root -g pmp /opt/pmp/backend/.env.example /etc/pmp/pmp.env
```

```bash
openssl rand -base64 48
```

ضع الناتج في `APP_SECRET` داخل `/etc/pmp/pmp.env`، وكلمة مرور القاعدة في `PGPASSWORD`. إن احتوت كلمة المرور على `#` أو مسافة فضعها بين علامتي اقتباس.

> **احفظ `APP_SECRET` في مكان آمن خارج الخادم.** بدونه لا يعمل التحقق بخطوتين ولا رموز الاسترجاع بعد استعادة نسخة احتياطية.

المنطقة الزمنية `TIME_ZONE` مضبوطة على `Africa/Tripoli`، وهي تحدد متى يبدأ اليوم في حساب المواعيد والتنبيهات.

## 5. مدير النظام الأول

ينشئ الأمر الجداول أيضًا، ويعرض كلمة مرور مؤقتة مرة واحدة:

```bash
cd /opt/pmp/backend && sudo -u pmp PMP_ENV_FILE=/etc/pmp/pmp.env node scripts/create-admin.js admin "مدير النظام"
```

## 6. الخدمة

```bash
cp /opt/pmp/deploy/pmp.service /etc/systemd/system/ && systemctl daemon-reload && systemctl enable --now pmp
```

```bash
curl -s http://127.0.0.1:3100/api/health
```

النتيجة المتوقعة `{"ok":true}`. إن لم تظهر، فالسبب في السجل:

```bash
journalctl -u pmp -n 50 --no-pager
```

## 7. nginx والشهادة

الموقع يعمل عبر HTTPS فقط. ضع الشهادة ومفتاحها في `/etc/pmp/tls/fullchain.pem` و`/etc/pmp/tls/privkey.pem`، ثم انسخ الملف وعدّل فيه `pmp.example.ly` إلى عنوانك:

```bash
cp /opt/pmp/deploy/nginx.conf /etc/nginx/sites-available/pmp && ln -s /etc/nginx/sites-available/pmp /etc/nginx/sites-enabled/pmp
```

```bash
nginx -t && systemctl reload nginx
```

افتح العنوان في المتصفح وادخل بحساب المدير. سيُطلب تفعيل التحقق بخطوتين ثم تغيير كلمة المرور.

ثم افتح **تقويم العمل**: العطلة الأسبوعية مضبوطة على الجمعة والسبت، وأضف العطلات الرسمية للسنة.

## استيراد كتالوج النظام السابق (اختياري)

ينشئ مشروعًا بالإدارات والتطبيقات والوظائف دون نسب الإنجاز أو الملاحظات. من جذر المستودع، بعد نسخ الملف إلى مكان يقرؤه المستخدم `pmp`:

```bash
install -m 644 backend/src/db/seed/catalog.json /opt/pmp/catalog.json
```

```bash
cd /opt/pmp/backend && sudo -u pmp PMP_ENV_FILE=/etc/pmp/pmp.env node scripts/import-catalog.js ../catalog.json ERP "منظومة ERP" "ERP system"
```

## التحديث

خذ نسخة احتياطية أولًا، ثم كرر أمري `rsync` و`npm` من الخطوة 3 (أمر `mkdir` لا يضر تكراره)، ثم:

```bash
systemctl restart pmp
```

تعمل الترحيلات الجديدة عند الإقلاع. الترحيلات للأمام فقط، فالرجوع إلى إصدار سابق يكون باستعادة النسخة الاحتياطية.

## النسخ الاحتياطي

لا يوجد نسخ احتياطي داخل النظام بعد. خذ نسخة يومية وانقلها خارج الخادم، ومعها `/etc/pmp/pmp.env` في مكان منفصل. النسخة **غير مشفّرة** وتحتوي كل البيانات.

```bash
install -d -m 700 -o postgres /var/backups/pmp && sudo -u postgres pg_dump -Fc -f /var/backups/pmp/pmp-$(date +%F).dump pmp
```

الاستعادة إلى قاعدة فارغة:

```bash
systemctl stop pmp && sudo -u postgres dropdb pmp && sudo -u postgres createdb --owner=pmp --encoding=UTF8 --template=template0 pmp
```

```bash
sudo -u postgres pg_restore --exit-on-error -d pmp /var/backups/pmp/pmp-YYYY-MM-DD.dump && systemctl start pmp
```

## فحص سلامة السجل

```bash
cd /opt/pmp/backend && sudo -u pmp PMP_ENV_FILE=/etc/pmp/pmp.env node scripts/verify-audit.js
```

الفحص يكشف التعديل والحذف داخل السجل. من يملك صلاحية كاملة على قاعدة البيانات يستطيع إعادة بناء السلسلة كلها، فاحتفظ بالنسخ الاحتياطية خارج الخادم.
