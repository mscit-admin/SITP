# دليل التثبيت

لخادم Ubuntu Server 24.04. الكود في `/opt/projects/SITP`، والإعدادات في `/etc/pmp`. الأوامر لمستخدم عادي يملك صلاحية `sudo`. لا تضع المجلد داخل `/home`: خدمة النظام ممنوعة من قراءته.

## التنصيب بالمعالج (الطريقة الموصى بها)

```bash
sudo apt-get update && sudo apt-get install -y git
```

```bash
sudo mkdir -p /opt/projects && sudo git clone -b main https://github.com/mscit-admin/SITP.git /opt/projects/SITP
```

```bash
sudo bash /opt/projects/SITP/platform/deploy/install.sh
```

يسأل بالعربية أو الإنجليزية عن:

| السؤال | الافتراضي |
|---|---|
| الفتح بعنوان IP أو باسم نطاق | عنوان IP للخادم |
| منفذ المتصفح (HTTPS) | 443 |
| منفذ HTTP الذي يحوّل إلى HTTPS (0 لإيقافه) | 80 |
| المنفذ الداخلي للخدمة | 3100 |
| الشهادة: ذاتية أو لديك شهادة | ذاتية |
| اسم دخول مدير النظام واسمه الكامل وكلمة مروره | `admin`، وكلمة مرور مؤقتة مولّدة |
| التحقق بخطوتين: للمدراء أو للجميع أو اختياري | للمدراء |
| كلمة مرور قاعدة البيانات | مولّدة |
| المنطقة الزمنية | `Africa/Tripoli` |
| استيراد كتالوج ERP القديم | لا |
| فتح المنافذ في `ufw` إن كان مفعّلًا | نعم |

ثم يعرض ملخصًا، ولا يغيّر شيئًا قبل موافقتك. إن توقف في منتصف العمل فحُلّ المشكلة وشغّله مرة أخرى. السجل في `/var/log/pmp-install.log`، ولا يحتوي كلمات مرور.

**شغّله مرة أخرى في أي وقت** لتحديث المنصة (يأخذ نسخة احتياطية أولًا)، أو لتغيير العنوان والمنافذ والشهادة، أو لتعيين كلمة مرور جديدة لمدير. البيانات والمفتاح السري يبقيان.

بعد التنصيب احفظ نسخة من `/etc/pmp/pmp.env` في مكان آمن خارج الخادم، وأضف العطلات الرسمية من **تقويم العمل**.

بقية هذه الصفحة للتنصيب اليدوي، وللنسخ الاحتياطي والاستعادة.

# التنصيب اليدوي

لتغيير المسار عدّله في الأوامر وفي ملفي `deploy/`.

## 1. المتطلبات

```bash
sudo apt-get update && sudo apt-get install -y git curl openssl postgresql nginx
```

يلزم Node.js 22.12 أو أحدث، ونسخة Ubuntu المدمجة أقدم من ذلك:

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
```

```bash
sudo apt-get install -y nodejs && node --version
```

## 2. الكود

```bash
sudo mkdir -p /opt/projects && sudo git clone -b main https://github.com/mscit-admin/SITP.git /opt/projects/SITP
```

```bash
cd /opt/projects/SITP/platform/backend && sudo npm ci --omit=dev
```

```bash
cd /opt/projects/SITP/platform/frontend && sudo npm ci && sudo npm run build
```

## 3. قاعدة البيانات

سيُطلب منك اختيار كلمة مرور لمستخدم القاعدة. احفظها للخطوة 4.

```bash
sudo -u postgres createuser --pwprompt pmp
```

```bash
sudo -u postgres createdb --owner=pmp --encoding=UTF8 --template=template0 pmp
```

## 4. الإعدادات

```bash
sudo useradd --system --home-dir /opt/projects/SITP --shell /usr/sbin/nologin pmp
```

```bash
sudo mkdir -p /etc/pmp/tls && sudo install -m 640 -o root -g pmp /opt/projects/SITP/platform/backend/.env.example /etc/pmp/pmp.env
```

يولّد هذا الأمر المفتاح السري ويضعه في الملف:

```bash
sudo sed -i "s|^APP_SECRET=.*|APP_SECRET=$(openssl rand -base64 48 | tr -d '\n')|" /etc/pmp/pmp.env
```

افتح الملف وضع كلمة مرور القاعدة في `PGPASSWORD`. إن احتوت على `#` أو مسافة فضعها بين علامتي اقتباس:

```bash
sudo nano /etc/pmp/pmp.env
```

> **احفظ `APP_SECRET` في مكان آمن خارج الخادم.** بدونه لا يعمل التحقق بخطوتين ولا رموز الاسترجاع بعد استعادة نسخة احتياطية.

المنطقة الزمنية `TIME_ZONE` مضبوطة على `Africa/Tripoli`، وهي تحدد متى يبدأ اليوم في حساب المواعيد والتنبيهات.

## 5. مدير النظام الأول

ينشئ الأمر الجداول أيضًا، ويعرض كلمة مرور مؤقتة مرة واحدة:

```bash
cd /opt/projects/SITP/platform/backend && sudo -u pmp PMP_ENV_FILE=/etc/pmp/pmp.env node scripts/create-admin.js admin "مدير النظام"
```

## 6. الخدمة

```bash
sudo cp /opt/projects/SITP/platform/deploy/pmp.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now pmp
```

```bash
curl -s http://127.0.0.1:3100/api/health
```

النتيجة المتوقعة `{"ok":true}`. إن لم تظهر، فالسبب في السجل:

```bash
sudo journalctl -u pmp -n 50 --no-pager
```

## 7. الشهادة وnginx

الدخول يعمل عبر HTTPS فقط. اكتب عنوان موقعك مكان `pmp.example.ly`، ونفّذ بقية أوامر هذه الخطوة في الجلسة نفسها:

```bash
PMP_DOMAIN=pmp.example.ly
```

**إن كانت لديك شهادة:** ضعها في `/etc/pmp/tls/fullchain.pem` ومفتاحها في `/etc/pmp/tls/privkey.pem`.

**للتجربة أو لشبكة داخلية:** أنشئ شهادة موقّعة ذاتيًا. يعرض المتصفح تحذيرًا عند أول دخول:

```bash
sudo openssl req -x509 -newkey rsa:2048 -nodes -days 825 -subj "/CN=$PMP_DOMAIN" -addext "subjectAltName=DNS:$PMP_DOMAIN" -keyout /etc/pmp/tls/privkey.pem -out /etc/pmp/tls/fullchain.pem
```

ثم في الحالتين:

```bash
sudo sed "s/pmp\.example\.ly/$PMP_DOMAIN/g" /opt/projects/SITP/platform/deploy/nginx.conf | sudo tee /etc/nginx/sites-available/pmp > /dev/null
```

```bash
sudo ln -sf /etc/nginx/sites-available/pmp /etc/nginx/sites-enabled/pmp && sudo nginx -t && sudo systemctl reload nginx
```

إن كان الجدار الناري `ufw` مفعّلًا:

```bash
sudo ufw allow 'Nginx Full'
```

يجب أن يشير العنوان إلى الخادم في DNS أو في ملف hosts على جهازك. افتحه في المتصفح وادخل باسم `admin` وكلمة المرور المؤقتة. سيُطلب تفعيل التحقق بخطوتين ثم تغيير كلمة المرور.

ثم افتح **تقويم العمل**: العطلة الأسبوعية مضبوطة على الجمعة والسبت، وأضف العطلات الرسمية للسنة.

## استيراد كتالوج النظام السابق (اختياري)

ينشئ مشروعًا بالإدارات والتطبيقات والوظائف دون نسب الإنجاز أو الملاحظات:

```bash
cd /opt/projects/SITP/platform/backend && sudo -u pmp PMP_ENV_FILE=/etc/pmp/pmp.env node scripts/import-catalog.js ../../backend/src/db/seed/catalog.json ERP "منظومة ERP" "ERP system"
```

## التحديث اليدوي

أو شغّل المعالج واختر التحديث. خذ نسخة احتياطية أولًا، ثم:

```bash
cd /opt/projects/SITP && sudo git pull --ff-only
```

```bash
cd /opt/projects/SITP/platform/backend && sudo npm ci --omit=dev && cd ../frontend && sudo npm ci && sudo npm run build
```

```bash
sudo systemctl restart pmp
```

تعمل الترحيلات الجديدة عند الإقلاع. الترحيلات للأمام فقط، فالرجوع إلى إصدار سابق يكون باستعادة النسخة الاحتياطية.

## البريد

من **إدارة المنصة ← البريد** بعد التنصيب. خذ من مزوّد البريد: عنوان خادم SMTP والمنفذ واسم المستخدم وكلمة المرور.

- المنفذ 587 مع STARTTLS أو 465 مع TLS. كثير من مزوّدي الخوادم يحجبون المنفذ 25.
- تُفحص شهادة خادم البريد دائمًا. إن كان لخادم مؤسستك شهادة من جهة داخلية، فأضف `Environment=NODE_EXTRA_CA_CERTS=/etc/pmp/mail-ca.pem` بالأمر `sudo systemctl edit pmp` تحت `[Service]`، ثم أعد تشغيل الخدمة.
- كلمة مرور البريد مشفّرة بـ `APP_SECRET`. إن تغيّر هذا المفتاح فأدخلها من جديد.
- حتى لا تُصنّف الرسائل غير مرغوبة، يجب أن يكون لنطاق المرسل سجلات SPF وDKIM في DNS. يعرفها مزوّد البريد.

## النسخ الاحتياطي

النسخة تشمل كل شيء، ومنه مرفقات المهام. إن كثرت المرفقات فراقب المساحة من **إدارة المنصة ← حالة النظام**.

لا يوجد نسخ احتياطي داخل النظام بعد. خذ نسخة يومية وانقلها خارج الخادم، ومعها `/etc/pmp/pmp.env` في مكان منفصل. النسخة **غير مشفّرة** وتحتوي كل البيانات.

```bash
sudo install -d -m 700 -o postgres /var/backups/pmp && sudo -u postgres pg_dump -Fc -f /var/backups/pmp/pmp-$(date +%F).dump pmp
```

الاستعادة **تحذف القاعدة الحالية** وتضع النسخة مكانها. غيّر `YYYY-MM-DD` إلى تاريخ النسخة، وتأكد من وجود الملف قبل البدء:

```bash
sudo ls -l /var/backups/pmp/
```

```bash
sudo systemctl stop pmp && sudo -u postgres dropdb pmp && sudo -u postgres createdb --owner=pmp --encoding=UTF8 --template=template0 pmp
```

```bash
sudo -u postgres pg_restore --exit-on-error -d pmp /var/backups/pmp/pmp-YYYY-MM-DD.dump && sudo systemctl start pmp
```

## فحص سلامة السجل

```bash
cd /opt/projects/SITP/platform/backend && sudo -u pmp PMP_ENV_FILE=/etc/pmp/pmp.env node scripts/verify-audit.js
```

الفحص يكشف التعديل والحذف داخل السجل. من يملك صلاحية كاملة على قاعدة البيانات يستطيع إعادة بناء السلسلة كلها، فاحتفظ بالنسخ الاحتياطية خارج الخادم.
