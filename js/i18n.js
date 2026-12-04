// claude-rtl-viewer · UI language: Persian / Arabic / English
// Plain script (no build). Files share globals and load in order from index.html.
// ---- UI language (menus, labels, tooltips only — message text is never touched) ----
var lang = 'fa';
const LANGS = { en:'English', fa:'فارسی', ar:'العربية' };
// English text -> [Persian, Arabic]
const L10N = {
  'Follow':['دنبال‌کردن','متابعة'], 'Last reply':['پاسخ آخر','آخر رد'], 'Total out':['کل خروجی','إجمالي الناتج'], 'Context':['کانتکست','السياق'],
  'Settings':['تنظیمات','الإعدادات'], 'Saved in this browser':['در همین مرورگر ذخیره می‌شود','محفوظة في هذا المتصفح'],
  'Language':['زبان','اللغة'], 'Menus, labels and tooltips':['منوها، برچسب‌ها و راهنماها','القوائم والتسميات والتلميحات'],
  'Reading':['خواندن','القراءة'], 'Text size':['اندازه متن','حجم النص'], 'Keys: + and −':['کلید: + و −','المفاتيح: + و −'],
  'Column width':['عرض ستون','عرض العمود'], 'Narrow is easier to read':['باریک‌تر راحت‌تر خوانده می‌شود','العمود الضيق أسهل للقراءة'],
  'Narrow':['باریک','ضيق'], 'Wide':['عریض','عريض'],
  'Line spacing':['فاصله خطوط','تباعد الأسطر'], 'Space between lines of text':['فاصله بین خط‌های متن','المسافة بين أسطر النص'],
  'Tight':['فشرده','متقارب'], 'Normal':['معمولی','عادي'], 'Airy':['باز','واسع'],
  'Messages':['پیام‌ها','الرسائل'], 'Tool calls':['فراخوانی ابزارها','استدعاءات الأدوات'],
  'Bash, Edit, Read… rows. Key: T':['ردیف‌های Bash، Edit، Read… — کلید T','صفوف Bash وEdit وRead… — المفتاح T'],
  'Group long tool runs':['گروه‌کردن ابزارهای پشت‌سرهم','تجميع سلاسل الأدوات الطويلة'],
  '4+ calls in a row fold into one row':['۴ فراخوانی یا بیشتر پشت‌سرهم، در یک ردیف جمع می‌شوند','٤ استدعاءات متتالية أو أكثر تُطوى في صف واحد'],
  'Token counts':['تعداد توکن‌ها','عدد التوكنات'], 'Per reply, top bar, tabs and agents':['در هر پاسخ، نوار بالا، زبانه‌ها و ایجنت‌ها','في كل رد والشريط العلوي والتبويبات والوكلاء'],
  'Times':['زمان‌ها','الأوقات'], 'Clock time on each message':['ساعت هر پیام','وقت كل رسالة'],
  'System notes':['یادداشت‌های سیستم','ملاحظات النظام'], 'Skill loaded, context summary, system lines':['بارگذاری مهارت، خلاصه کانتکست، خطوط سیستم','تحميل المهارة، ملخص السياق، أسطر النظام'],
  'Fold code blocks':['بستن بلوک‌های کد','طيّ كتل الشيفرة'], 'Code starts closed; click to open':['کد بسته نمایش داده می‌شود؛ برای باز کردن کلیک کنید','تظهر الشيفرة مطوية؛ انقر لفتحها'],
  'Open agent reports':['باز کردن گزارش ایجنت‌ها','فتح تقارير الوكلاء'], 'Show agent reports expanded':['گزارش ایجنت‌ها باز نمایش داده شود','عرض تقارير الوكلاء مفتوحة'],
  'Behavior':['رفتار','السلوك'], 'Follow active session':['دنبال‌کردن جلسه فعال','متابعة الجلسة النشطة'],
  'Jump to whichever session replied last':['پرش به جلسه‌ای که آخر از همه پاسخ داد','الانتقال إلى الجلسة التي ردّت أخيرًا'],
  'Stick to latest':['ماندن روی آخرین پیام','البقاء عند الأحدث'], 'Keep the newest message in view':['جدیدترین پیام همیشه دیده شود','إبقاء أحدث رسالة ظاهرة'],
  'Hide top bar on scroll':['پنهان شدن نوار بالا با اسکرول','إخفاء الشريط العلوي عند التمرير'], 'Bar hides while you scroll down':['با اسکرول به پایین، نوار پنهان می‌شود','يختفي الشريط عند التمرير للأسفل'],
  'Messages per page':['پیام در هر صفحه','الرسائل في كل صفحة'], 'How many load before “Show older”':['چند پیام پیش از «نمایش قدیمی‌تر» بارگذاری شود','عدد ما يُحمَّل قبل «عرض الأقدم»'],
  'Keyboard shortcuts':['میان‌برهای صفحه‌کلید','اختصارات لوحة المفاتيح'],
  'Next prompt of yours':['پیام بعدی شما','رسالتك التالية'], 'Previous prompt of yours':['پیام قبلی شما','رسالتك السابقة'],
  'Show / hide tool calls':['نمایش / پنهان کردن ابزارها','إظهار / إخفاء الأدوات'], 'Jump to latest message':['پرش به آخرین پیام','الانتقال إلى أحدث رسالة'],
  'Open settings':['باز کردن تنظیمات','فتح الإعدادات'], 'Close panel / preview':['بستن پنل یا پیش‌نمایش','إغلاق اللوحة أو المعاينة'],
  'Works with any keyboard layout (Persian too). Shift-click a link = separate window.':['با هر چیدمان صفحه‌کلید کار می‌کند (فارسی هم). Shift+کلیک روی لینک = پنجره جدا.','يعمل مع أي تخطيط للوحة المفاتيح (والعربية أيضًا). Shift+نقر على رابط = نافذة منفصلة.'],
  'Reset to defaults':['بازگشت به پیش‌فرض','استعادة الافتراضي'], 'Settings reset':['تنظیمات به پیش‌فرض برگشت','تمت استعادة الإعدادات'],
  'You':['شما','أنت'], 'sent mid-turn':['وسط کار فرستاده شد','أُرسلت أثناء العمل'],
  'Summary':['خلاصه','ملخص'], 'Tools':['ابزارها','الأدوات'], 'Error':['خطا','خطأ'], 'Screenshot':['اسکرین‌شات','لقطة شاشة'],
  'Skill loaded':['مهارت بارگذاری شد','تم تحميل المهارة'], 'System':['سیستم','النظام'], 'Task prompt':['دستور ایجنت','مهمة الوكيل'],
  'Task':['تسک','مهمة'], 'Answer':['پاسخ','إجابة'], 'Image':['تصویر','صورة'], 'Question':['سؤال','سؤال'], 'Background task':['تسک پس‌زمینه','مهمة في الخلفية'],
  'Latest':['آخرین','الأحدث'], 'Copy':['کپی','نسخ'], '✓ Copied':['✓ کپی شد','✓ تم النسخ'],
  'Open in window':['باز کردن در پنجره','فتح في نافذة'], 'Open in window ↗':['باز کردن در پنجره ↗','فتح في نافذة ↗'], 'Open ↗':['باز کردن ↗','فتح ↗'],
  'Checking link…':['در حال بررسی لینک…','جارٍ فحص الرابط…'], 'Loading…':['در حال بارگذاری…','جارٍ التحميل…'], 'Main':['اصلی','الرئيسية'],
  'Changes':['تغییرات','التغييرات'], 'File':['فایل','الملف'], 'Edited in this session':['در این جلسه ویرایش شده','عُدّل في هذه الجلسة'],
  'Show more':['بیشتر','عرض المزيد'], 'Show less':['کمتر','عرض أقل'], 'Show all lines':['نمایش همه خطوط','عرض كل الأسطر'],
  'Collapse':['بستن','طيّ'], 'Expand':['باز کردن','توسيع'],
  'Tool calls shown':['ابزارها نمایش داده شدند','تم إظهار الأدوات'], 'Tool calls hidden':['ابزارها پنهان شدند','تم إخفاء الأدوات'],
  'No newer prompt':['پیام جدیدتری نیست','لا توجد رسالة أحدث'], 'No older prompt — use “Show older”':['پیام قدیمی‌تری نیست — «نمایش قدیمی‌تر» را بزنید','لا توجد رسالة أقدم — استخدم «عرض الأقدم»'],
  'Could not load the file. Is the viewer server running?':['فایل باز نشد. سرور نمایشگر روشن است؟','تعذّر تحميل الملف. هل خادم العارض يعمل؟'],
  'File not found. It may have moved or been deleted.':['فایل پیدا نشد. شاید جابه‌جا یا حذف شده.','الملف غير موجود. ربما نُقل أو حُذف.'],
  'File is larger than 5 MB.':['فایل بزرگ‌تر از ۵ مگابایت است.','الملف أكبر من 5 ميغابايت.'],
  'This site does not allow being shown inside another page.':['این سایت اجازه نمایش داخل صفحه دیگر را نمی‌دهد.','هذا الموقع لا يسمح بعرضه داخل صفحة أخرى.'],
  'Page not found (404). It may not exist yet, or it is private and needs you to be signed in.':['صفحه پیدا نشد (404). شاید هنوز ساخته نشده، یا خصوصی است و باید وارد حساب شوید.','الصفحة غير موجودة (404). ربما لم تُنشأ بعد، أو أنها خاصة وتتطلب تسجيل الدخول.'],
  // tooltips / labels
  'Follow: jump to whichever session replied last.':['دنبال‌کردن: پرش به جلسه‌ای که آخر از همه پاسخ داد.','متابعة: الانتقال إلى الجلسة التي ردّت أخيرًا.'],
  'Tokens Claude wrote since your last prompt (the current or last answer).':['توکن‌هایی که Claude از آخرین پیام شما نوشته (پاسخ فعلی یا آخر).','التوكنات التي كتبها Claude منذ آخر رسالة لك (الرد الحالي أو الأخير).'],
  'All tokens Claude wrote in this session.':['همه توکن‌هایی که Claude در این جلسه نوشته.','كل التوكنات التي كتبها Claude في هذه الجلسة.'],
  'How much of the context window the last turn used (what Claude reads each turn).':['چه مقدار از پنجره کانتکست در آخرین نوبت پر شد (چیزی که Claude هر نوبت می‌خواند).','مقدار نافذة السياق المستخدم في آخر دور (ما يقرؤه Claude في كل دور).'],
  'Settings — text, messages, behavior, shortcuts':['تنظیمات — متن، پیام‌ها، رفتار، میان‌برها','الإعدادات — النص والرسائل والسلوك والاختصارات'],
  'Close settings':['بستن تنظیمات','إغلاق الإعدادات'], 'Smaller text':['متن کوچک‌تر','نص أصغر'], 'Larger text':['متن بزرگ‌تر','نص أكبر'],
  'Reset text size':['بازنشانی اندازه متن','إعادة حجم النص'], 'Click to reset to 17':['برای برگشت به ۱۷ کلیک کنید','انقر للعودة إلى 17'],
  'You sent this while Claude was still working':['این را وقتی Claude هنوز کار می‌کرد فرستادید','أرسلت هذا بينما كان Claude لا يزال يعمل'],
  'Output tokens Claude wrote in this reply':['توکن‌های خروجی Claude در این پاسخ','توكنات الناتج التي كتبها Claude في هذا الرد'],
  'Scroll controls':['کنترل اسکرول','أدوات التمرير'],
  'Auto-scroll is on — click to pause':['اسکرول خودکار روشن است — برای توقف کلیک کنید','التمرير التلقائي يعمل — انقر للإيقاف'],
  'Auto-scroll paused — click to follow the newest message':['اسکرول خودکار متوقف است — برای دنبال‌کردن آخرین پیام کلیک کنید','التمرير التلقائي متوقف — انقر لمتابعة أحدث رسالة'],
  'Jump to the newest message (G)':['پرش به جدیدترین پیام (G)','الانتقال إلى أحدث رسالة (G)'], 'Link preview':['پیش‌نمایش لینک','معاينة الرابط'],
  'Open in a separate window (Shift-click a link does this directly)':['باز کردن در پنجره جدا (Shift+کلیک روی لینک هم همین کار را می‌کند)','فتح في نافذة منفصلة (Shift+نقر على رابط يفعل ذلك مباشرة)'],
  'Close':['بستن','إغلاق'],
  'Thinking…':['در حال فکر کردن…','يفكّر…'], 'Writing…':['در حال نوشتن…','يكتب…'], 'Running':['در حال اجرای','جارٍ تشغيل'],
  'Message Claude…':['پیام به Claude…','رسالة إلى Claude…'], 'Message Claude':['پیام به Claude','رسالة إلى Claude'],
  'Send':['ارسال','إرسال'], 'Send (Enter)':['ارسال (Enter)','إرسال (Enter)'],
  'Enter to send · Shift+Enter new line':['Enter ارسال · Shift+Enter خط جدید','Enter للإرسال · Shift+Enter سطر جديد'],
  'Sending…':['در حال ارسال…','جارٍ الإرسال…'], 'Sent ✓':['ارسال شد ✓','تم الإرسال ✓'],
  'This session is not open in a terminal any more.':['این جلسه دیگر در ترمینال باز نیست.','هذه الجلسة لم تعد مفتوحة في الطرفية.'],
  'Sending works only for sessions running in iTerm2.':['ارسال فقط برای جلسه‌هایی کار می‌کند که در iTerm2 باز هستند.','الإرسال يعمل فقط للجلسات المفتوحة في iTerm2.'],
  'The viewer server restarted. Reload the page (⌘R).':['سرور نمایشگر دوباره راه‌اندازی شد. صفحه را تازه کنید (⌘R).','أُعيد تشغيل خادم العارض. أعد تحميل الصفحة (⌘R).'],
  'Could not reach the viewer server.':['به سرور نمایشگر دسترسی نیست.','تعذّر الوصول إلى خادم العارض.'], 'UI language':['زبان رابط','لغة الواجهة'],
};
// text with numbers
const L10N_RX = [
  [/^(\d+) tools?$/, ['$1 ابزار','$1 أدوات']],
  [/^(\d+) calls?$/, ['$1 فراخوانی','$1 استدعاءات']],
  [/^(\d+\+?) new$/, ['$1 جدید','$1 جديدة']],
  [/^↑ ([\d.]+k?) tok$/, ['↑ $1 توکن','↑ $1 توكن']],
  [/^↑ Show (\d+) older \((\d+) hidden\)$/, ['↑ نمایش $1 پیام قدیمی‌تر ($2 پنهان)','↑ عرض $1 أقدم ($2 مخفية)']],
  [/^(\d+) changed lines? marked green$/, ['$1 خط تغییرکرده، سبز شده','$1 أسطر معدّلة باللون الأخضر']],
  [/^(\d+) live sessions$/, ['$1 جلسه فعال','$1 جلسات نشطة']],
  [/^(Error|Screenshot) ×(\d+)$/, [m=>({Error:'خطا',Screenshot:'اسکرین‌شات'})[m]+' ×', m=>({Error:'خطأ',Screenshot:'لقطة شاشة'})[m]+' ×']],
];
function tr(s){
  if (lang==='en' || !s) return s;
  const i = lang==='fa' ? 0 : 1, t = s.trim(); if (!t) return s;
  const hit = L10N[t]; if (hit) return s.replace(t, hit[i]);
  for (const [rx,o] of L10N_RX){ const m=t.match(rx); if (!m) continue;
    const out = typeof o[i]==='function' ? o[i](m[1])+m[2] : t.replace(rx,o[i]); return s.replace(t,out); }
  return s;
}
const I18N_SKIP = '.md, pre, code, script, style, .tab, .lmfile, .flink, textarea, input';
const I18N_ATTR = ['data-tip','aria-label','title','placeholder'];
let i18nBusy = false;
function i18nNode(root){
  if (!root || root.nodeType===3){ if (root) i18nText(root); return; }
  if (root.nodeType!==1 || root.closest(I18N_SKIP)) return;
  const w=document.createTreeWalker(root, NodeFilter.SHOW_TEXT|NodeFilter.SHOW_ELEMENT, { acceptNode:n=>
    n.nodeType===1 && n.matches(I18N_SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  let n=root; do { n.nodeType===3 ? i18nText(n) : i18nAttrs(n); } while ((n=w.nextNode()));
}
function i18nText(n){
  if (n.parentElement && n.parentElement.closest(I18N_SKIP)) return;
  if (n._en===undefined || (n.nodeValue!==n._en && n.nodeValue!==n._tr)) n._en=n.nodeValue;   // code changed it
  const v=tr(n._en); n._tr=v; if (n.nodeValue!==v) n.nodeValue=v;
}
function i18nAttrs(e){
  I18N_ATTR.forEach(a=>{ const v=e.getAttribute(a); if (v===null) return;
    e._en ||= {}; e._tr ||= {};
    if (e._en[a]===undefined || (v!==e._en[a] && v!==e._tr[a])) e._en[a]=v;
    const t=tr(e._en[a]); e._tr[a]=t; if (v!==t) e.setAttribute(a,t); });
}
function applyLang(){
  const rtl = lang!=='en';
  document.body.classList.toggle('rtlui', rtl);
  ['setPop','toast'].forEach(id=>{ const e=document.getElementById(id); if (e) e.dir = rtl?'rtl':'ltr'; });
  i18nBusy=true; i18nNode(document.body); document.querySelectorAll('textarea[placeholder], input[placeholder]').forEach(i18nAttrs); i18nBusy=false;
}
new MutationObserver(ms=>{ if (i18nBusy) return; i18nBusy=true;
  for (const m of ms){
    if (m.type==='attributes') i18nAttrs(m.target);
    else m.addedNodes.forEach(i18nNode);
  }
  i18nBusy=false; }).observe(document.documentElement, { childList:true, subtree:true, attributes:true, attributeFilter:I18N_ATTR });
