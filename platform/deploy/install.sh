#!/usr/bin/env bash
# Interactive installer for Ubuntu Server: asks its questions first, shows a summary, then does the work.
#   sudo git clone -b main https://github.com/mscit-admin/SITP.git /opt/projects/SITP
#   sudo bash /opt/projects/SITP/platform/deploy/install.sh
# Run it again to update, or to change the address, ports or certificate: data and the secret key are kept.
set -Eeuo pipefail
umask 022

PLATFORM=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
ENV_FILE=/etc/pmp/pmp.env
SAVED=/etc/pmp/install.conf             # the answers, without passwords: defaults for the next run
LOG=/var/log/pmp-install.log
SITE=/etc/nginx/sites-available/pmp
STATE=/var/lib/pmp                      # StateDirectory of pmp.service: the encrypted backups

# ---------------------------------------------------------------- talking
LANG_UI='ar'
m() { if [ "$LANG_UI" = ar ]; then printf '%s' "$1"; else printf '%s' "$2"; fi; }
say() { printf '%s\n' "$(m "$1" "$2")"; }
warn() { printf '\n! %s\n' "$(m "$1" "$2")"; }
die() { printf '\n✗ %s\n' "$(m "$1" "$2")" >&2; trap - ERR; exit 1; }
input() { IFS= read -r "$@" || die 'انتهى الإدخال قبل اكتمال الأسئلة. لم يكتمل التنصيب.' 'The input ended before the questions did. Not installed.'; }
# ask VAR "ar" "en" default check: repeats until check accepts the answer (it prints why not)
ask() {
  local var=$1 def=$4 check=$5 v
  while :; do
    printf '\n%s%s: ' "$(m "$2" "$3")" "${def:+ [$def]}"
    input v
    v=${v:-$def}
    v=${v#"${v%%[![:space:]]*}"}; v=${v%"${v##*[![:space:]]}"}
    if "$check" "$v"; then printf -v "$var" '%s' "$v"; return; fi
  done
}
yes_no() {   # yes_no "ar" "en" y|n
  local v
  while :; do
    printf '\n%s [%s]: ' "$(m "$1" "$2")" "$(if [ "$3" = y ]; then m 'نعم/لا، الافتراضي نعم' 'Y/n'; else m 'نعم/لا، الافتراضي لا' 'y/N'; fi)"
    input v
    case ${v:-$3} in [yY]*|نعم|ن) return 0 ;; [nN]*|لا|ل) return 1 ;; esac
  done
}
choose() {   # choose VAR default count: a number from 1 to count
  local v
  while :; do
    printf '%s [%s]: ' "$(m 'اختر الرقم' 'Choose a number')" "$2"
    input v; v=${v:-$2}
    if [[ $v =~ ^[0-9]$ ]] && [ "$v" -ge 1 ] && [ "$v" -le "$3" ]; then printf -v "$1" '%s' "$v"; return; fi
  done
}

# ---------------------------------------------------------------- checks of the answers
no() { printf '  %s\n' "$(m "$1" "$2")"; return 1; }
is_ip() {
  local o; [[ $1 =~ ^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$ ]] || { no 'اكتب عنوان IPv4 مثل 192.168.1.10' 'Enter an IPv4 address such as 192.168.1.10'; return; }
  for o in "${BASH_REMATCH[@]:1}"; do [ "$((10#$o))" -le 255 ] || { no 'عنوان IP غير صالح' 'Not a valid IP address'; return; }; done
}
is_domain() { [[ $1 =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]*[a-z0-9])$ ]] || no 'اكتب النطاق فقط بأحرف صغيرة، مثل pmp.example.ly (دون https:// أو منفذ)' 'Enter only the name in lower case, such as pmp.example.ly (no https:// and no port)'; }
port_number() { [[ $1 =~ ^[1-9][0-9]{0,4}$ ]] && [ "$1" -le 65535 ]; }
# free, or already served by the given program (a second site of the same nginx is fine)
port_free() {
  local used; used=$(ss -Hltnp "sport = :$1" 2>/dev/null || true)
  [ -z "$used" ] || grep -q "\"$2\"" <<<"$used"
}
# the configuration file of another nginx site that would answer for this address on this port, if any:
# nginx only warns about that, and serves the other site
other_site() {
  command -v nginx >/dev/null || return 0
  { nginx -T 2>/dev/null || true; } | sed -e '/^# configuration file /b' -e 's/#.*//' -e 's/[{};]/ &\n/g' | awk -v port="$1" -v name="$ADDRESS" '
    function done_() { if (hit && !found) { print file; found = 1 } hit = on = named = 0 }
    /^# configuration file / { done_(); file = $4; sub(/:$/, "", file); next }
    file ~ /\/pmp$/ { next }
    $1 == "server" && $2 == "{" { done_() }
    $1 == "listen" { p = $2; a = ""; if (p ~ /:[0-9]+$/) { a = p; sub(/:[0-9]+$/, "", a); sub(/^.*:/, "", p) } else if (p !~ /^[0-9]+$/) { a = p; p = 80 }
      if (p == port) { on = 1; if (a !~ /^(|\*|0\.0\.0\.0|127\..*|localhost|\[::1?\])$/) hit = 1 } }
    $1 == "server_name" { for (i = 2; i <= NF; i++) if ($i == name) named = 1 }
    on && named { hit = 1 }
    END { done_() }'
}
no_other_site() { local f; f=$(other_site "$1"); [ -z "$f" ] || no "موقع آخر على nginx يستخدم المنفذ $1 لهذا العنوان ($f). اختر منفذًا آخر" "Another nginx site already uses port $1 for this address ($f). Choose another port"; }
is_https_port() {
  port_number "$1" || { no 'رقم منفذ من 1 إلى 65535' 'A port number from 1 to 65535'; return; }
  port_free "$1" nginx || no "المنفذ $1 يستخدمه برنامج آخر على هذا الخادم" "Port $1 is used by another program on this server" || return
  no_other_site "$1"
}
is_http_port() { [ "$1" = 0 ] && return; [ "$1" != "$HTTPS_PORT" ] || { no 'اختر منفذًا مختلفًا عن منفذ HTTPS' 'Choose a port other than the HTTPS port'; return; }; is_https_port "$1"; }
is_api_port() {
  port_number "$1" && [ "$1" -ge 1024 ] || { no 'رقم منفذ من 1024 إلى 65535' 'A port number from 1024 to 65535'; return; }
  [ "$1" != "$HTTPS_PORT" ] && [ "$1" != "$HTTP_PORT" ] || { no 'المنفذ مستخدم في إجابة سابقة' 'You already gave this port to something else'; return; }
  [ "$1" = "$OLD_API_PORT" ] || port_free "$1" '' || no "المنفذ $1 يستخدمه برنامج آخر على هذا الخادم" "Port $1 is used by another program on this server"
}
is_cert() { [ -f "$1" ] && [[ $1 != *[[:space:]\;]* ]] && openssl x509 -in "$1" -noout -checkend 0 >/dev/null 2>&1 || no 'الملف غير موجود، أو ليس شهادة PEM سارية' 'No such file, or not a valid PEM certificate that is still in date'; }
is_key() {
  [ -f "$1" ] && [[ $1 != *[[:space:]\;]* ]] && [ "$(openssl pkey -in "$1" -pubout -passin pass: 2>/dev/null)" = "$(openssl x509 -in "$CERT" -noout -pubkey)" ] ||
    no 'الملف غير موجود، أو ليس مفتاح هذه الشهادة' 'No such file, or not the key of this certificate'
}
is_username() { [[ $1 =~ ^[a-z0-9][a-z0-9._-]{1,59}$ ]] || no 'حرفان على الأقل من a-z و0-9 و. _ -' 'At least 2 characters of a-z 0-9 . _ -'; }
is_name() { [ -n "$1" ] && [ ${#1} -le 200 ] || no 'اكتب الاسم' 'Enter the name'; }
is_zone() { [[ $1 =~ ^[A-Za-z0-9_+/-]+$ ]] && [ -f "/usr/share/zoneinfo/$1" ] || no 'منطقة غير معروفة. مثال: Africa/Tripoli' 'Unknown time zone. Example: Africa/Tripoli'; }

secret() {   # secret VAR "ar" "en" check: typed twice, not shown; empty = generate
  local v again
  while :; do
    printf '\n%s: ' "$(m "$2" "$3")"; input -s v; echo
    if [ -z "$v" ]; then printf -v "$1" '%s' ''; return; fi
    "$4" "$v" || continue
    printf '%s: ' "$(m 'أعد كتابتها' 'Type it again')"; input -s again; echo
    if [ "$v" = "$again" ]; then printf -v "$1" '%s' "$v"; return; fi
    no 'غير متطابقتين' 'They do not match' || true
  done
}
is_admin_password() {
  [ ${#1} -ge 12 ] && [[ $1 =~ [0-9] ]] && [[ $1 =~ [^0-9[:punct:][:space:]] ]] && [[ ${1,,} != *"$ADMIN_USER"* ]] ||
    no '12 حرفًا على الأقل، تجمع حروفًا وأرقامًا، ولا تحتوي اسم الدخول' 'At least 12 characters with letters and digits, without the sign-in name'
}
is_db_password() { [ ${#1} -ge 10 ] && [[ $1 =~ ^[A-Za-z0-9._@%+=:,/-]+$ ]] || no '10 أحرف على الأقل من الحروف الإنجليزية والأرقام و ._@%+=:,/-' 'At least 10 characters of letters, digits and ._@%+=:,/-'; }

# ---------------------------------------------------------------- doing
STEP=; SHOW_PASSWORD=
step() { STEP=$(m "$1" "$2"); printf '\n▸ %s\n' "$STEP"; printf '\n=== %s\n' "$2" >>"$LOG"; }
run() { "$@" >>"$LOG" 2>&1 </dev/null; }
failed() {
  printf '\n✗ %s: %s\n' "$(m 'توقف التنصيب عند' 'Stopped at')" "$STEP" >&2
  tail -n 15 "$LOG" >&2 || true
  printf '\n%s %s\n' "$(m 'السجل الكامل في' 'The full log is in')" "$LOG" >&2
  # already stored, so it would be lost otherwise
  [ -z "$SHOW_PASSWORD" ] || printf '\n%s %s / %s\n' "$(m 'حساب المدير الذي أُنشئ:' 'The administrator created:')" "$ADMIN_USER" "$SHOW_PASSWORD" >&2
  say 'بعد حل المشكلة شغّل المعالج مرة أخرى؛ ما أُنجز لا يضيع.' 'Solve the problem and run the installer again; nothing done so far is lost.' >&2
}
as_postgres() { (cd / && sudo -u postgres "$@"); }
as_pmp() { (cd "$PLATFORM/backend" && sudo -u pmp PMP_ENV_FILE="$ENV_FILE" STATE_DIRECTORY="$STATE" /usr/bin/node "$@"); }
env_get() { sed -n "s/^$1=//p" "$ENV_FILE" 2>/dev/null | tail -n 1 | sed "s/^'\(.*\)'$/\1/"; }
env_set() {   # the value goes through the environment, so it is not visible in the process list
  V=$2 awk -v k="$1" 'BEGIN { v = ENVIRON["V"] } index($0, k "=") == 1 { print k "=" v; f = 1; next } { print } END { if (!f) print k "=" v }' "$ENV_FILE" >"$ENV_FILE.new"
  cat "$ENV_FILE.new" >"$ENV_FILE"; rm -f "$ENV_FILE.new"
}
node_ok() { [ -x /usr/bin/node ] && /usr/bin/node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=12)?0:1)'; }

build() {
  step 'تجهيز الخادم (npm)' 'Backend packages (npm)'
  (cd "$PLATFORM/backend" && run npm ci --omit=dev)
  step 'بناء الواجهة' 'Building the frontend'
  (cd "$PLATFORM/frontend" && run npm ci && run npm run build)
  chmod -R a+rX "$PLATFORM"
  sudo -u www-data test -r "$PLATFORM/frontend/dist/index.html" || { say "لا يستطيع nginx قراءة $PLATFORM. افحص صلاحيات المجلدات التي فوقه." "nginx cannot read $PLATFORM. Check the permissions of the folders above it." | tee -a "$LOG"; return 1; }
}
healthy() {
  local port; port=$(env_get PORT)
  for _ in $(seq 20); do curl -fs --noproxy '*' "http://127.0.0.1:$port/api/health" >/dev/null 2>&1 && return; sleep 1; done
  journalctl -u pmp -n 20 --no-pager >>"$LOG" 2>&1 || true
  return 1
}
install_unit() { sed "s|/opt/projects/SITP/platform|$PLATFORM|g" "$PLATFORM/deploy/pmp.service" >/etc/systemd/system/pmp.service; }
start_service() {
  step 'تشغيل الخدمة' 'Starting the service'
  run systemctl daemon-reload; run systemctl enable pmp; run systemctl restart pmp
  healthy
}

update() {
  local db file; db=$(env_get PGDATABASE)
  step 'نسخة احتياطية قبل التحديث' 'Backup before the update'
  install -d -m 700 -o postgres /var/backups/pmp
  file=/var/backups/pmp/$db-before-update-$(date +%F-%H%M%S).dump
  run as_postgres pg_dump -Fc -f "$file" "$db"
  say "  $file" "  $file"
  step 'تنزيل الإصدار الجديد' 'Downloading the new version'
  run git -C "$PLATFORM" pull --ff-only
  build
  install_unit
  start_service
  say $'\n✓ اكتمل التحديث.' $'\n✓ Updated.'
}

is_backup() { [ -f "$1" ] && [ "$(head -c 8 -- "$1")" = PMPBACK1 ] || no 'الملف غير موجود، أو ليس نسخة احتياطية مشفّرة من المنصة' 'No such file, or not an encrypted backup of the platform'; }
is_recovery_key() { local k; k=$(tr -dc 'A-Za-z0-8' <<<"$1"); [ ${#k} = 32 ] || no 'المفتاح 32 حرفًا ورقمًا في 8 مجموعات' 'The key has 32 letters and digits, in 8 groups'; }
# A backup made on this server or another one, with its recovery key. The present data is saved first.
restore() {
  local file key name copy code=0
  ask file 'مسار ملف النسخة (.pmpbak) على هذا الخادم' 'Path of the backup file (.pmpbak) on this server' '' is_backup
  ask key 'مفتاح الاستعادة' 'Recovery key' '' is_recovery_key
  warn 'ستحل النسخة محل كل البيانات الحالية. ما أُدخل بعدها لن يبقى إلا في نسخة تؤخذ الآن تلقائيًا.' 'The backup replaces all present data. What was entered after it stays only in a backup that is taken now automatically.'
  yes_no 'أكمل الاستعادة؟' 'Restore it?' n || { say 'أُلغيت. لم يتغير شيء.' 'Cancelled. Nothing was changed.'; return 0; }
  step 'تجهيز ملف النسخة' 'Preparing the backup file'
  install -d -m 700 -o pmp -g pmp "$STATE" "$STATE/backups"
  name=$(basename -- "$file"); [[ $name =~ ^pmp-[0-9]{8}-[0-9]{6}-(auto|manual|before-restore)\.pmpbak$ ]] || name=pmp-$(date -u +%Y%m%d-%H%M%S)-manual.pmpbak
  copy=$STATE/backups/$name
  [ "$file" -ef "$copy" ] || install -m 600 -o pmp -g pmp -- "$file" "$copy"
  install_unit; run systemctl daemon-reload
  step 'الاستعادة' 'Restoring'
  run systemctl stop pmp
  printf '%s\n' "$key" | as_pmp scripts/restore-backup.js "$copy" >>"$LOG" 2>&1 || code=$?
  [ $code = 0 ] || tail -n 3 "$LOG" >&2
  start_service
  [ $code = 0 ] || die 'لم تتم الاستعادة، وبقيت البيانات الحالية كما هي.' 'Not restored. The present data is unchanged.'
  say $'\n✓ تمت الاستعادة. ادخل بحسابات النسخة وكلمات مرورها.' $'\n✓ Restored. Sign in with the accounts and passwords of the backup.'
}

# ---------------------------------------------------------------- start
printf '\n1) العربية\n2) English\n'
printf '[1]: '; input L; [ "${L:-1}" = 2 ] && LANG_UI=en

[ "$(id -u)" = 0 ] || die 'شغّل المعالج بـ sudo.' 'Run the installer with sudo.'
command -v apt-get >/dev/null || die 'هذا المعالج لـ Ubuntu Server.' 'This installer is for Ubuntu Server.'
case $PLATFORM in /home/*|/root/*) die 'انقل المجلد خارج /home و/root (مثل /opt/projects)، فالخدمة ممنوعة من قراءتهما.' 'Move the folder out of /home and /root (for example to /opt/projects): the service may not read them.' ;; *[[:space:]]*) die 'مسار المجلد يحتوي مسافة.' 'The folder path contains a space.' ;; esac
for c in openssl ss; do command -v "$c" >/dev/null || die "الأداة $c غير موجودة" "$c is missing"; done
install -m 600 /dev/null "$LOG"
trap failed ERR

say $'\n═══ تنصيب منصة إدارة المشاريع البرمجية ═══\nاضغط Enter لقبول القيمة بين القوسين. لا يتغير شيء على الخادم قبل موافقتك على الملخص.' \
    $'\n═══ Software Projects Platform: installation ═══\nPress Enter to accept the value in brackets. Nothing changes on the server until you accept the summary.'

EXISTING=0; [ -s "$ENV_FILE" ] && [ -n "$(env_get APP_SECRET)" ] && EXISTING=1
DONE=1; MODE=1; ADDRESS=; HTTPS_PORT=443; HTTP_PORT=80; TLS=1; CERT=; KEY=; ZONE=Africa/Tripoli; MFA=1; OLD_API_PORT=
# shellcheck source=/dev/null
[ -f "$SAVED" ] && . "$SAVED"
API_PORT=3100
if [ $EXISTING = 1 ]; then OLD_API_PORT=$(env_get PORT); API_PORT=${OLD_API_PORT:-3100}; fi
FINISHED=$EXISTING                      # an installation that stopped half way asks everything again, and keeps its key
if [ $EXISTING = 1 ] && [ "$DONE" = 0 ]; then
  FINISHED=0; say $'\nلم يكتمل التنصيب السابق. نكمله الآن.' $'\nThe previous installation did not finish. Continuing it.'
elif [ $EXISTING = 1 ]; then
  say $'\nالمنصة منصّبة على هذا الخادم. ماذا تريد؟\n  1) تحديثها إلى آخر إصدار (مع نسخة احتياطية)\n  2) تغيير الإعدادات: العنوان والمنافذ والشهادة وغيرها (تبقى البيانات)\n  3) استعادة نسخة احتياطية مشفّرة\n  4) خروج' \
      $'\nThe platform is already installed here. What do you want to do?\n  1) Update it to the latest version (with a backup first)\n  2) Change the settings: address, ports, certificate and so on (data stays)\n  3) Restore an encrypted backup\n  4) Leave'
  choose W 1 4
  [ "$W" = 4 ] && exit 0
  [ "$W" = 3 ] && { restore; exit 0; }
  [ "$W" = 1 ] && { update; exit 0; }
fi

# ---------------------------------------------------------------- questions
say $'\n── العنوان ──\nكيف سيفتح المستخدمون المنصة؟\n  1) بعنوان IP\n  2) باسم نطاق' $'\n── Address ──\nHow will people open the platform?\n  1) By IP address\n  2) By domain name'
OLD_MODE=$MODE; choose MODE "$MODE" 2
[ "$MODE" = "$OLD_MODE" ] || ADDRESS=
if [ "$MODE" = 1 ]; then
  [ -n "$ADDRESS" ] || ADDRESS=$(hostname -I 2>/dev/null | tr ' ' '\n' | grep -m1 -E '^[0-9]+(\.[0-9]+){3}$' || true)
  ask ADDRESS 'عنوان IP للخادم كما يصل إليه المستخدمون' 'IP address of the server, as people reach it' "$ADDRESS" is_ip
else
  ask ADDRESS 'اسم النطاق' 'Domain name' "$ADDRESS" is_domain
fi

say $'\n── المنافذ ──' $'\n── Ports ──'
ask HTTPS_PORT 'منفذ فتح المنصة في المتصفح (HTTPS)' 'Port to open the platform in the browser (HTTPS)' "$HTTPS_PORT" is_https_port
ask HTTP_PORT 'منفذ HTTP الذي يحوّل الزائر إلى HTTPS (0 لإيقافه)' 'HTTP port that redirects visitors to HTTPS (0 to turn it off)' "$HTTP_PORT" is_http_port
ask API_PORT 'المنفذ الداخلي للخدمة (لا يُفتح للخارج)' 'Internal port of the service (not opened to the outside)' "$API_PORT" is_api_port

say $'\n── شهادة HTTPS ──\n  1) إنشاء شهادة ذاتية (يعرض المتصفح تحذيرًا عند أول دخول)\n  2) لدي شهادة' $'\n── HTTPS certificate ──\n  1) Create a self-signed one (browsers show a warning at the first visit)\n  2) I have a certificate'
choose TLS "$TLS" 2
if [ "$TLS" = 2 ]; then
  ask CERT 'مسار ملف الشهادة (fullchain.pem)' 'Path of the certificate file (fullchain.pem)' "$CERT" is_cert
  ask KEY 'مسار ملف المفتاح (privkey.pem)' 'Path of the key file (privkey.pem)' "$KEY" is_key
fi

SET_ADMIN=1; ADMIN_USER=; ADMIN_NAME=; ADMIN_PASSWORD=; DB_PASSWORD=
say $'\n── مدير النظام ──' $'\n── System administrator ──'
if [ $FINISHED = 1 ] && ! yes_no 'إنشاء مدير نظام جديد، أو تعيين كلمة مرور جديدة لمدير موجود؟' 'Create another administrator, or set a new password for an existing one?' n; then SET_ADMIN=0; fi
if [ $SET_ADMIN = 1 ]; then
  ask ADMIN_USER 'اسم الدخول' 'Sign-in name' admin is_username
  ask ADMIN_NAME 'الاسم الكامل' 'Full name' "$(m 'مدير النظام' 'System administrator')" is_name
  secret ADMIN_PASSWORD 'كلمة المرور، 12 حرفًا على الأقل (لا تظهر أثناء الكتابة. Enter لتوليد كلمة مؤقتة)' 'Password, at least 12 characters (not shown while typing. Enter to generate a temporary one)' is_admin_password
fi
# a rule saved on the page Administration > Security policy wins over the settings file
SAVED_MFA=; [ $EXISTING = 0 ] || SAVED_MFA=$(as_postgres psql -d "$(env_get PGDATABASE)" -Atc "SELECT value->>'mfa_mode' FROM app_settings WHERE key = 'security'" 2>/dev/null || true)
if [ -n "$SAVED_MFA" ]; then
  say "التحقق بخطوتين محدد من صفحة «سياسة الأمان» في المنصة ($SAVED_MFA)، ويُغيَّر منها." "Two-step verification is set on the platform's Security policy page ($SAVED_MFA); change it there."
else
say $'\nالتحقق بخطوتين (تطبيق مصادقة على الهاتف):\n  1) إلزامي لمدراء النظام\n  2) إلزامي للجميع\n  3) اختياري للجميع' $'\nTwo-step verification (an authenticator app on the phone):\n  1) Required for system administrators\n  2) Required for everyone\n  3) Optional for everyone'
choose MFA "$MFA" 3
fi

say $'\n── قاعدة البيانات والنظام ──' $'\n── Database and system ──'
if [ $EXISTING = 0 ]; then secret DB_PASSWORD 'كلمة مرور قاعدة البيانات (Enter لتوليدها تلقائيًا، وهو الأفضل)' 'Database password (Enter to generate one, which is best)' is_db_password; fi
ask ZONE 'المنطقة الزمنية' 'Time zone' "$ZONE" is_zone
IMPORT=0
if [ $FINISHED = 0 ] && yes_no 'استيراد كتالوج منظومة ERP القديمة كمشروع أول؟' 'Import the catalogue of the previous ERP system as a first project?' n; then IMPORT=1; fi
FIREWALL=0
if command -v ufw >/dev/null && grep -q '^Status: active' <<<"$(ufw status 2>/dev/null)" && yes_no 'الجدار الناري ufw مفعّل. أفتح فيه منافذ المنصة؟' 'The ufw firewall is on. Open the platform ports in it?' y; then FIREWALL=1; fi

URL=https://$ADDRESS; [ "$HTTPS_PORT" = 443 ] || URL=$URL:$HTTPS_PORT
MFA_MODE=${SAVED_MFA:-$(case $MFA in 1) echo admins ;; 2) echo required ;; *) echo optional ;; esac)}
generated() { if [ -n "$1" ]; then m 'التي كتبتها' 'the one you typed'; else m 'تُولَّد تلقائيًا' 'generated'; fi; }
say $'\n═══ الملخص ═══' $'\n═══ Summary ═══'
say "  الرابط:              $URL" "  Address:             $URL"
say "  تحويل HTTP:          $([ "$HTTP_PORT" = 0 ] && echo 'متوقف' || echo "المنفذ $HTTP_PORT")" "  HTTP redirect:       $([ "$HTTP_PORT" = 0 ] && echo off || echo "port $HTTP_PORT")"
say "  المنفذ الداخلي:      $API_PORT" "  Internal port:       $API_PORT"
say "  الشهادة:             $([ "$TLS" = 1 ] && echo 'ذاتية' || echo "$CERT")" "  Certificate:         $([ "$TLS" = 1 ] && echo self-signed || echo "$CERT")"
[ $SET_ADMIN = 0 ] || say "  مدير النظام:         $ADMIN_USER ($ADMIN_NAME)، كلمة المرور: $(generated "$ADMIN_PASSWORD")" "  Administrator:       $ADMIN_USER ($ADMIN_NAME), password: $(generated "$ADMIN_PASSWORD")"
say "  التحقق بخطوتين:      $(case $MFA_MODE in admins) echo 'لمدراء النظام' ;; required) echo 'للجميع' ;; *) echo 'اختياري' ;; esac)" "  Two-step sign-in:    $MFA_MODE"
[ $EXISTING = 1 ] || say "  كلمة مرور القاعدة:   $(generated "$DB_PASSWORD")" "  Database password:   $(generated "$DB_PASSWORD")"
say "  المنطقة الزمنية:     $ZONE" "  Time zone:           $ZONE"
say "  المجلد:              $PLATFORM" "  Folder:              $PLATFORM"
yes_no 'أبدأ التنصيب بهذه الإعدادات؟' 'Install with these settings?' y || { say 'أُلغي. لم يتغير شيء.' 'Cancelled. Nothing was changed.'; exit 0; }

# ---------------------------------------------------------------- work
export DEBIAN_FRONTEND=noninteractive
step 'تثبيت البرامج المطلوبة' 'Installing the required programs'
run apt-get update
run apt-get install -y curl git openssl openssh-client postgresql nginx
if ! node_ok; then
  step 'تثبيت Node.js 22' 'Installing Node.js 22'
  curl -fsSL https://deb.nodesource.com/setup_22.x -o /tmp/pmp-nodesource.sh 2>>"$LOG"
  run bash /tmp/pmp-nodesource.sh; rm -f /tmp/pmp-nodesource.sh
  run apt-get install -y nodejs
  node_ok
fi
build

step 'قاعدة البيانات' 'Database'
run systemctl enable --now postgresql
for _ in $(seq 15); do as_postgres psql -Atc 'SELECT 1' >/dev/null 2>&1 && break; sleep 1; done
id pmp >/dev/null 2>&1 || run useradd --system --home-dir "$PLATFORM" --shell /usr/sbin/nologin pmp
install -d -m 755 /etc/pmp; install -d -m 700 /etc/pmp/tls
if [ $EXISTING = 0 ]; then
  [ -n "$DB_PASSWORD" ] || DB_PASSWORD=$(openssl rand -hex 24)
  if [ "$(as_postgres psql -Atc "SELECT 1 FROM pg_roles WHERE rolname = 'pmp'")" != 1 ]; then run as_postgres createuser pmp; fi
  if [ "$(as_postgres psql -Atc "SELECT 1 FROM pg_database WHERE datname = 'pmp'")" != 1 ]; then
    run as_postgres createdb --owner=pmp --encoding=UTF8 --template=template0 pmp
  elif [ "$(as_postgres psql -d pmp -Atc "SELECT to_regclass('public.users') IS NOT NULL")" = t ]; then
    warn 'توجد قاعدة بيانات pmp فيها بيانات من تنصيب سابق، ولا يوجد ملف إعداداتها. ستبقى البيانات، لكن التحقق بخطوتين المفعّل سابقًا لن يعمل بمفتاح جديد.' \
         'There is a pmp database with data from an earlier installation, without its settings file. The data stays, but two-step verification set up earlier will not work with a new key.'
    yes_no 'أكمل باستخدام القاعدة الموجودة؟' 'Continue with the existing database?' n || die 'توقف التنصيب. لم تُمس القاعدة.' 'Stopped. The database was not touched.'
  fi
  (cd / && printf "ALTER ROLE pmp LOGIN PASSWORD '%s';\n" "$DB_PASSWORD" | sudo -u postgres psql -v ON_ERROR_STOP=1 -q >>"$LOG" 2>&1)
fi

step 'ملف الإعدادات' 'Settings file'
save_answers() { { echo "DONE=$1"; for v in MODE ADDRESS HTTPS_PORT HTTP_PORT TLS ZONE MFA; do printf '%s=%q\n' "$v" "${!v}"; done
  if [ "$TLS" = 2 ]; then printf 'CERT=%q\nKEY=%q\n' "$CERT" "$KEY"; fi; } >"$SAVED"; chmod 600 "$SAVED"; }
save_answers "$FINISHED"
if [ $EXISTING = 0 ]; then
  install -m 640 -o root -g pmp "$PLATFORM/backend/.env.example" "$ENV_FILE"
  env_set PGPASSWORD "'$DB_PASSWORD'"
  env_set PGPORT "$(as_postgres psql -Atc 'SHOW port')"
  env_set APP_SECRET "$(openssl rand -base64 48 | tr -d '\n')"
fi
env_set PORT "$API_PORT"; env_set TIME_ZONE "$ZONE"; env_set MFA_MODE "$MFA_MODE"
chown root:pmp "$ENV_FILE"; chmod 640 "$ENV_FILE"

if [ $SET_ADMIN = 1 ]; then
  step 'حساب مدير النظام' 'Administrator account'
  while :; do
    if [ -z "$ADMIN_PASSWORD" ]; then
      OUT=$(as_pmp scripts/create-admin.js "$ADMIN_USER" "$ADMIN_NAME" 2>>"$LOG" </dev/null)
      SHOW_PASSWORD=$(sed -n 's/^temporary password: //p' <<<"$OUT"); break
    fi
    CODE=0; printf '%s\n' "$ADMIN_PASSWORD" | as_pmp scripts/create-admin.js "$ADMIN_USER" "$ADMIN_NAME" --password-stdin >>"$LOG" 2>&1 || CODE=$?
    [ $CODE = 0 ] && break
    [ $CODE = 2 ] || false
    no 'كلمة المرور شائعة أو طويلة جدًا، أو أقصر مما تطلبه سياسة الأمان. اختر غيرها.' 'The password is too common, too long, or shorter than the security policy asks. Choose another.' || true
    secret ADMIN_PASSWORD 'كلمة المرور (Enter لتوليد كلمة مؤقتة)' 'Password (Enter to generate a temporary one)' is_admin_password
  done
fi

if [ "$TLS" = 1 ]; then
  CERT=/etc/pmp/tls/fullchain.pem; KEY=/etc/pmp/tls/privkey.pem
  KIND=$([ "$MODE" = 1 ] && echo IP || echo DNS)
  # kept while it still fits, so browsers that accepted it do not warn again
  if ! openssl x509 -in $CERT -noout -checkend 2592000 >/dev/null 2>&1 || ! grep -qE "(DNS|IP Address):${ADDRESS//./\\.}\$" <<<"$(openssl x509 -in $CERT -noout -ext subjectAltName 2>/dev/null)"; then
    step 'شهادة HTTPS' 'HTTPS certificate'
    run openssl req -x509 -newkey rsa:2048 -nodes -days 825 -subj "/CN=$ADDRESS" -addext "subjectAltName=$KIND:$ADDRESS" -keyout $KEY -out $CERT
    chmod 600 $KEY
  fi
fi

step 'الخدمة وnginx' 'Service and nginx'
install_unit
EDIT=(-e "s|/opt/projects/SITP/platform|$PLATFORM|g" -e "s|pmp\.example\.ly|$ADDRESS|g" -e "s|/etc/pmp/tls/fullchain\.pem|$CERT|" -e "s|/etc/pmp/tls/privkey\.pem|$KEY|"
  -e "s|127\.0\.0\.1:3100|127.0.0.1:$API_PORT|" -e "s|listen 443 |listen $HTTPS_PORT |" -e "s|listen \[::\]:443 |listen [::]:$HTTPS_PORT |")
if [ "$HTTP_PORT" = 0 ]; then EDIT+=(-e '/^#http-start/,/^#http-end/d'); else EDIT+=(-e "s|listen 80;|listen $HTTP_PORT;|" -e "s|listen \[::\]:80;|listen [::]:$HTTP_PORT;|"); fi
# on another port, HSTS would also force HTTPS on everything else at this address
[ "$HTTPS_PORT" = 443 ] || EDIT+=(-e "s|https://\$host\$request_uri|https://\$host:$HTTPS_PORT\$request_uri|" -e '/Strict-Transport-Security/d')
[ -s /proc/net/if_inet6 ] || EDIT+=(-e '/listen \[::\]/d')
[ -f "$SITE" ] && cp -p "$SITE" "$SITE.before"
sed "${EDIT[@]}" "$PLATFORM/deploy/nginx.conf" >"$SITE"
ln -sf "$SITE" /etc/nginx/sites-enabled/pmp
if ! run nginx -t; then      # leave the server's other sites working
  if [ -f "$SITE.before" ]; then mv "$SITE.before" "$SITE"; else rm -f /etc/nginx/sites-enabled/pmp; fi
  false
fi
rm -f "$SITE.before"
start_service
run systemctl enable nginx; run systemctl reload-or-restart nginx
if [ $FIREWALL = 1 ]; then run ufw allow "$HTTPS_PORT/tcp"; [ "$HTTP_PORT" = 0 ] || run ufw allow "$HTTP_PORT/tcp"; fi

step 'فحص الرابط' 'Checking the address'
# the address itself when it is this server's own: a site listening on that one address would win over ours
AT=127.0.0.1; [ "$MODE" = 1 ] && grep -qwF -- "$ADDRESS" <<<"$(hostname -I 2>/dev/null)" && AT=$ADDRESS
fetch() { curl -sk --max-time 10 --noproxy '*' --connect-to "$ADDRESS:$HTTPS_PORT:$AT:$HTTPS_PORT" "$URL$1" "${@:2}"; }
SEEN=0; for _ in 1 2 3 4 5; do [ "$(fetch /api/health)" = '{"ok":true}' ] && [ "$(fetch / | sha256sum)" = "$(sha256sum <"$PLATFORM/frontend/dist/index.html")" ] && { SEEN=1; break; }; sleep 1; done
if [ $SEEN = 0 ]; then
  { echo "$URL answers with something other than the platform:"; fetch / -D - | head -n 12; nginx -t; } >>"$LOG" 2>&1 || true
  false
fi

if [ $IMPORT = 1 ]; then
  step 'استيراد الكتالوج' 'Importing the catalogue'
  as_pmp scripts/import-catalog.js "$PLATFORM/../backend/src/db/seed/catalog.json" ERP 'منظومة ERP' 'ERP system' >>"$LOG" 2>&1 </dev/null ||
    warn 'لم يُستورد الكتالوج (ربما استُورد من قبل). بقية التنصيب سليمة.' 'The catalogue was not imported (perhaps it already was). The rest of the installation is fine.'
fi

save_answers 1
trap - ERR
say $'\n══════════════════════════════\n✓ اكتمل التنصيب' $'\n══════════════════════════════\n✓ Installed'
say "  الرابط:       $URL" "  Address:    $URL"
if [ $SET_ADMIN = 1 ]; then
  say "  اسم الدخول:   $ADMIN_USER" "  Sign-in:    $ADMIN_USER"
  if [ -n "$SHOW_PASSWORD" ]; then
    printf '  %s %s\n' "$(m 'كلمة المرور:' 'Password:  ')" "$SHOW_PASSWORD"
    say '  احفظها الآن: لا تظهر مرة أخرى، وسيُطلب تغييرها عند أول دخول.' '  Save it now: it is not shown again, and has to be changed at the first sign-in.'
  fi
fi
[ "$MODE" = 1 ] || say '  يجب أن يشير النطاق إلى هذا الخادم في DNS.' '  The domain has to point to this server in DNS.'
[ $FINISHED = 1 ] || say "  فعّل النسخ الاحتياطي من إدارة المنصة ← النسخ الاحتياطي، واحفظ مفتاح الاستعادة خارج هذا الخادم." \
    "  Turn on backups in Administration > Backups, and keep the recovery key somewhere off this server."
