// claude-perfect-ui · UI language: Persian / Arabic / English
// Plain script (no build). Files share globals and load in order from index.html.
// ---- UI language (menus, labels, tooltips only — message text is never touched) ----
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
  '4+ calls in a row fold into one row':['4 فراخوانی یا بیشتر پشت‌سرهم، در یک ردیف جمع می‌شوند','4 استدعاءات متتالية أو أكثر تُطوى في صف واحد'],
  'Token counts':['تعداد توکن‌ها','عدد التوكنات'], 'Per reply, top bar, tabs and agents':['در هر پاسخ، نوار بالا، زبانه‌ها و ایجنت‌ها','في كل رد والشريط العلوي والتبويبات والوكلاء'],
  'Times':['زمان‌ها','الأوقات'], 'Clock time on each message':['ساعت هر پیام','وقت كل رسالة'],
  'System notes':['یادداشت‌های سیستم','ملاحظات النظام'], 'Skill loaded, context summary, system lines':['بارگذاری مهارت، خلاصه کانتکست، خطوط سیستم','تحميل المهارة، ملخص السياق، أسطر النظام'],
  'Fold code blocks':['بستن بلوک‌های کد','طيّ كتل الشيفرة'], 'Code starts closed; click to open':['کد بسته نمایش داده می‌شود؛ برای باز کردن کلیک کنید','تظهر الشيفرة مطوية؛ انقر لفتحها'],
  'Open agent reports':['باز کردن گزارش ایجنت‌ها','فتح تقارير الوكلاء'], 'Show agent reports expanded':['گزارش ایجنت‌ها باز نمایش داده شود','عرض تقارير الوكلاء مفتوحة'],
  'Behavior':['رفتار','السلوك'],
  'Group tabs by project':['گروه‌بندی تب‌ها بر اساس پروژه','تجميع التبويبات حسب المشروع'],
  'Tabs of the same folder sit together. Right-click a tab or group for colors':['تب‌های یک پوشه کنار هم می‌نشینند. برای رنگ، روی تب یا گروه راست‌کلیک کنید','تبويبات المجلد نفسه تجتمع معًا. انقر بزر الفأرة الأيمن على تبويب أو مجموعة لتغيير اللون'],
  'Tab color':['رنگ تب','لون التبويب'], 'Color':['رنگ','اللون'], 'No color':['بدون رنگ','بلا لون'], 'Group name':['نام گروه','اسم المجموعة'],
  'Expand group':['باز کردن گروه','توسيع المجموعة'], 'Collapse group':['جمع کردن گروه','طي المجموعة'],
  'Right-click: tab color':['راست‌کلیک: رنگ تب','زر أيمن: لون التبويب'],
  'Click: fold / unfold · Right-click: name and color':['کلیک: باز / بسته · راست‌کلیک: نام و رنگ','نقرة: طي / فتح · زر أيمن: الاسم واللون'],
  'Grey':['خاکستری','رمادي'], 'Blue':['آبی','أزرق'], 'Red':['قرمز','أحمر'], 'Yellow':['زرد','أصفر'], 'Green':['سبز','أخضر'],
  'Pink':['صورتی','وردي'], 'Purple':['بنفش','بنفسجي'], 'Cyan':['فیروزه‌ای','سماوي'], 'Orange':['نارنجی','برتقالي'], 'Follow active session':['دنبال‌کردن جلسه فعال','متابعة الجلسة النشطة'],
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
  'Latest':['آخرین','الأحدث'], 'Copy':['کپی','نسخ'], 'Choose a folder and start a new session':['یک پوشه انتخاب کن و جلسه‌ی جدید شروع کن','اختر مجلدًا وابدأ جلسة جديدة'], 'Could not open the folder picker':['پنجره‌ی انتخاب پوشه باز نشد','تعذّر فتح نافذة اختيار المجلد'], 'Folder for the new session (full path):':['پوشه‌ی جلسه‌ی جدید (مسیر کامل):','مجلد الجلسة الجديدة (المسار الكامل):'], 'Reply':['پاسخ دادن','رد'], '✓ Copied':['✓ کپی شد','✓ تم النسخ'],
  'Open in window':['باز کردن در پنجره','فتح في نافذة'], 'Open in window ↗':['باز کردن در پنجره ↗','فتح في نافذة ↗'], 'Open ↗':['باز کردن ↗','فتح ↗'],
  'Checking link…':['در حال بررسی لینک…','جارٍ فحص الرابط…'], 'Loading…':['در حال بارگذاری…','جارٍ التحميل…'], 'Main':['اصلی','الرئيسية'],
  'Changes':['تغییرات','التغييرات'], 'File':['فایل','الملف'], 'Edited in this session':['در این جلسه ویرایش شده','عُدّل في هذه الجلسة'],
  'Show more':['بیشتر','عرض المزيد'], 'Show less':['کمتر','عرض أقل'], 'Show all lines':['نمایش همه خطوط','عرض كل الأسطر'],
  'Pasted text':['متن چسبانده‌شده','نص ملصق'],
  'Blocked: your network is not allowed':['مسدود شد: شبکه‌ی شما مجاز نیست','محظور: شبكتك غير مسموح بها'],
  'Anthropic blocked this request because of where it came from. Turn on your VPN or proxy, then send again.':['Anthropic این درخواست را به‌خاطر محل اتصال شما مسدود کرد. VPN یا پروکسی را روشن کنید و دوباره بفرستید.','حظرت Anthropic هذا الطلب بسبب مكان الاتصال. شغّل VPN أو البروكسي ثم أرسل مجددًا.'],
  'Not signed in':['وارد حساب نشده‌اید','لم تسجّل الدخول'],
  'Run /login in a terminal, then send again.':['در ترمینال /login را اجرا کنید و دوباره بفرستید.','شغّل /login في الطرفية ثم أرسل مجددًا.'],
  'Limit reached':['به سقف مصرف رسیدید','تم بلوغ الحد'],
  'You hit a rate or usage limit. Wait a bit, then send again.':['به سقف سرعت یا مصرف رسیدید. کمی صبر کنید و دوباره بفرستید.','بلغت حد السرعة أو الاستخدام. انتظر قليلًا ثم أرسل مجددًا.'],
  'Anthropic is busy':['سرویس Anthropic شلوغ است','خدمة Anthropic مشغولة'],
  'The service had a problem. Try again in a minute.':['سرویس دچار مشکل شد. یک دقیقه دیگر دوباره امتحان کنید.','حدثت مشكلة في الخدمة. حاول مجددًا بعد دقيقة.'],
  'Can’t reach Anthropic':['اتصال به Anthropic برقرار نشد','تعذّر الوصول إلى Anthropic'],
  'Check your internet and VPN, then send again.':['اینترنت و VPN خود را بررسی کنید و دوباره بفرستید.','تحقق من الإنترنت و VPN ثم أرسل مجددًا.'],
  'Claude could not answer':['Claude نتوانست پاسخ دهد','لم يتمكن Claude من الرد'],
  'The request to Anthropic failed. Try again.':['درخواست به Anthropic ناموفق بود. دوباره امتحان کنید.','فشل الطلب إلى Anthropic. حاول مجددًا.'],
  'Details':['جزئیات','التفاصيل'],
  'Collapse':['بستن','طيّ'], 'Expand':['باز کردن','توسيع'],
  'Tool calls shown':['ابزارها نمایش داده شدند','تم إظهار الأدوات'], 'Tool calls hidden':['ابزارها پنهان شدند','تم إخفاء الأدوات'],
  'No newer prompt':['پیام جدیدتری نیست','لا توجد رسالة أحدث'], 'No older prompt — use “Show older”':['پیام قدیمی‌تری نیست — «نمایش قدیمی‌تر» را بزنید','لا توجد رسالة أقدم — استخدم «عرض الأقدم»'],
  'Could not load the file. Is the viewer server running?':['فایل باز نشد. سرور نمایشگر روشن است؟','تعذّر تحميل الملف. هل خادم العارض يعمل؟'],
  'File not found. It may have moved or been deleted.':['فایل پیدا نشد. شاید جابه‌جا یا حذف شده.','الملف غير موجود. ربما نُقل أو حُذف.'],
  'File is larger than 5 MB.':['فایل بزرگ‌تر از 5 مگابایت است.','الملف أكبر من 5 ميغابايت.'],
  'This site does not allow being shown inside another page.':['این سایت اجازه نمایش داخل صفحه دیگر را نمی‌دهد.','هذا الموقع لا يسمح بعرضه داخل صفحة أخرى.'],
  'Page not found (404). It may not exist yet, or it is private and needs you to be signed in.':['صفحه پیدا نشد (404). شاید هنوز ساخته نشده، یا خصوصی است و باید وارد حساب شوید.','الصفحة غير موجودة (404). ربما لم تُنشأ بعد، أو أنها خاصة وتتطلب تسجيل الدخول.'],
  'Can\'t reach this address. Is the server running?':['به این آدرس دسترسی نیست. سرورش روشن است؟','تعذّر الوصول إلى هذا العنوان. هل الخادم يعمل؟'],
  'Local network address: preview not available here.':['آدرس شبکه محلی: پیش‌نمایش اینجا در دسترس نیست.','عنوان شبكة محلية: المعاينة غير متاحة هنا.'],
  'Could not check this link (the viewer server did not answer).':['بررسی این لینک ممکن نشد (سرور نمایشگر پاسخ نداد).','تعذّر فحص هذا الرابط (خادم العارض لم يستجب).'],
  // tooltips / labels
  'Follow: jump to whichever session replied last.':['دنبال‌کردن: پرش به جلسه‌ای که آخر از همه پاسخ داد.','متابعة: الانتقال إلى الجلسة التي ردّت أخيرًا.'],
  'Tokens Claude wrote since your last prompt (the current or last answer).':['توکن‌هایی که Claude از آخرین پیام شما نوشته (پاسخ فعلی یا آخر).','التوكنات التي كتبها Claude منذ آخر رسالة لك (الرد الحالي أو الأخير).'],
  'All tokens Claude wrote in this session.':['همه توکن‌هایی که Claude در این جلسه نوشته.','كل التوكنات التي كتبها Claude في هذه الجلسة.'],
  'How much of the context window the last turn used (what Claude reads each turn).':['چه مقدار از پنجره کانتکست در آخرین نوبت پر شد (چیزی که Claude هر نوبت می‌خواند).','مقدار نافذة السياق المستخدم في آخر دور (ما يقرؤه Claude في كل دور).'],
  'Settings — text, messages, behavior, shortcuts':['تنظیمات — متن، پیام‌ها، رفتار، میان‌برها','الإعدادات — النص والرسائل والسلوك والاختصارات'],
  'Close settings':['بستن تنظیمات','إغلاق الإعدادات'], 'Smaller text':['متن کوچک‌تر','نص أصغر'], 'Larger text':['متن بزرگ‌تر','نص أكبر'],
  'Reset text size':['بازنشانی اندازه متن','إعادة حجم النص'], 'Click to reset to 17':['برای برگشت به 17 کلیک کنید','انقر للعودة إلى 17'],
  'You sent this while Claude was still working':['این را وقتی Claude هنوز کار می‌کرد فرستادید','أرسلت هذا بينما كان Claude لا يزال يعمل'],
  'Output tokens Claude wrote in this reply':['توکن‌های خروجی Claude در این پاسخ','توكنات الناتج التي كتبها Claude في هذا الرد'],
  'Scroll controls':['کنترل اسکرول','أدوات التمرير'],
  'Auto-scroll is on — click to pause':['اسکرول خودکار روشن است — برای توقف کلیک کنید','التمرير التلقائي يعمل — انقر للإيقاف'],
  'Auto-scroll paused — click to follow the newest message':['اسکرول خودکار متوقف است — برای دنبال‌کردن آخرین پیام کلیک کنید','التمرير التلقائي متوقف — انقر لمتابعة أحدث رسالة'],
  'Jump to the newest message (G)':['پرش به جدیدترین پیام (G)','الانتقال إلى أحدث رسالة (G)'], 'Link preview':['پیش‌نمایش لینک','معاينة الرابط'],
  'Open in a separate window (Shift-click a link does this directly)':['باز کردن در پنجره جدا (Shift+کلیک روی لینک هم همین کار را می‌کند)','فتح في نافذة منفصلة (Shift+نقر على رابط يفعل ذلك مباشرة)'],
  'Close':['بستن','إغلاق'],
  'Cloned':['کپی شد','تم النسخ'], 'Could not clone':['کپی نشد','تعذّر النسخ'], '(copy)':['(کپی)','(نسخة)'],
  'Compact conversation':['فشرده‌سازی گفتگو','ضغط المحادثة'], 'Could not compact':['فشرده‌سازی انجام نشد','تعذّر الضغط'],
  'Compact conversation (/compact): summarize it to free context':['فشرده‌سازی گفتگو (/compact): خلاصه می‌کند تا کانتکست آزاد شود','ضغط المحادثة (/compact): يلخّصها لتحرير السياق'],
  'Enter to send · Shift+Enter new line · / commands · @ files · ↑ history · Shift+Tab mode':['Enter ارسال · Shift+Enter خط جدید · / دستورها · @ فایل‌ها · ↑ تاریخچه · Shift+Tab حالت','Enter للإرسال · Shift+Enter سطر جديد · / الأوامر · @ الملفات · ↑ السجل · Shift+Tab الوضع'],
  'Switching mode…':['در حال تغییر حالت…','جارٍ تغيير الوضع…'],
  'Ask first':['اول بپرس','اسأل أولاً'],
  'Accept edits':['پذیرش ویرایش‌ها','قبول التعديلات'],
  'Plan mode':['حالت برنامه‌ریزی','وضع التخطيط'],
  'Auto':['خودکار','تلقائي'],
  'Bypass permissions':['رد شدن از مجوزها','تجاوز الأذونات'],
  "Don't ask":['نپرس','لا تسأل'],
  'Permission mode':['حالت مجوز','وضع الأذونات'],
  'Permission mode (Shift+Tab to switch)':['حالت مجوز (Shift+Tab برای تغییر)','وضع الأذونات (Shift+Tab للتبديل)'],
  'Pressed as Shift+Tab in the terminal.':['در ترمینال با Shift+Tab زده می‌شود.','يُضغط كـ Shift+Tab في الطرفية.'],
  'Used from your next message.':['از پیام بعدی شما اعمال می‌شود.','يُستخدم من رسالتك التالية.'],
  'Mode changed':['حالت عوض شد','تم تغيير الوضع'],
  'Mode changed — used from your next message':['حالت عوض شد — از پیام بعدی اعمال می‌شود','تم تغيير الوضع — يُستخدم من رسالتك التالية'],
  'Answer the open question first':['اول به سؤال باز جواب بدهید','أجب عن السؤال المفتوح أولاً'],
  'This mode is not turned on in this session':['این حالت در این جلسه فعال نیست','هذا الوضع غير مفعّل في هذه الجلسة'],
  'Could not change mode':['تغییر حالت نشد','تعذّر تغيير الوضع'],
  'Loading files…':['در حال بارگذاری فایل‌ها…','جارٍ تحميل الملفات…'],
  'No matching file':['فایلی پیدا نشد','لا يوجد ملف مطابق'],
  'Took it back from the queue':['از صف برگشت','أُعيد من قائمة الانتظار'],
  'Press Esc again to clear':['برای پاک کردن دوباره Esc بزنید','اضغط Esc مرة أخرى للمسح'],
  'Prompt cleared — press ↑ to get it back':['متن پاک شد؛ برای برگرداندن ↑ بزنید','تم مسح النص — اضغط ↑ لاستعادته'],
  'Stop':['توقف','إيقاف'],
  'Stopped':['متوقف شد','تم الإيقاف'],
  'Nothing to stop':['چیزی برای توقف نیست','لا شيء لإيقافه'],
  'Stop Claude (Esc)':['توقف Claude (Esc)','إيقاف Claude (Esc)'],
  'Add to queue':['افزودن به صف','أضف إلى الطابور'],
  'Add to queue: sent when Claude finishes (Enter) · ⌘Enter: stop and send now':['افزودن به صف: بعد از اتمام Claude ارسال می‌شود (Enter) · ⌘Enter: توقف و ارسال فوری','أضف إلى الطابور: يُرسل عندما ينتهي Claude (Enter) · ⌘Enter: أوقف وأرسل الآن'],
  'Reload session':['بارگذاری مجدد جلسه','إعادة تحميل الجلسة'],
  'Claude is working — reload when it is done':['Claude در حال کار است؛ بعد از اتمام دوباره بارگذاری کنید','Claude يعمل — أعد التحميل عند الانتهاء'],
  'Could not reload':['بارگذاری مجدد نشد','تعذّرت إعادة التحميل'],
  'Already up to date — this session runs in the background, so each message starts a fresh Claude with your latest settings':['به‌روز است؛ این جلسه در پس‌زمینه اجرا می‌شود و هر پیام یک Claude تازه با آخرین تنظیمات شما شروع می‌کند','محدّثة بالفعل — تعمل هذه الجلسة في الخلفية، وكل رسالة تبدأ Claude جديدًا بأحدث إعداداتك'],
  'Reloading… the session restarts in its terminal tab':['در حال بارگذاری مجدد… جلسه در تب ترمینال خودش دوباره شروع می‌شود','جارٍ إعادة التحميل… تُعاد الجلسة في تبويب الطرفية'],
  'Compacting… the summary appears when it is done':['در حال فشرده‌سازی… خلاصه بعد از اتمام نمایش داده می‌شود','جارٍ الضغط… يظهر الملخص عند الانتهاء'],
  'Older sessions':['جلسه‌های قدیمی‌تر','جلسات أقدم'], 'Show fewer':['نمایش کمتر','عرض أقل'],
  'Open in terminal':['باز کردن در ترمینال','فتح في الطرفية'], 'Clone session':['کپی جلسه','نسخ الجلسة'],
  'Already open — showing it here.':['از قبل باز است — همین‌جا نشانش می‌دهم.','مفتوحة بالفعل — تُعرض هنا.'],
  'Resumed in the background.':['در پس‌زمینه ادامه پیدا کرد.','استُؤنفت في الخلفية.'],
  'New session started in the background.':['جلسه‌ی جدید در پس‌زمینه باز شد.','بدأت جلسة جديدة في الخلفية.'],
  'New session in':['جلسه‌ی جدید در','جلسة جديدة في'],
  'Runs in the background — no terminal':['در پس‌زمینه اجرا می‌شود — بدون ترمینال','تعمل في الخلفية — بلا طرفية'],
  'First message…':['اولین پیام…','الرسالة الأولى…'],
  'Starting…':['در حال شروع…','جارٍ البدء…'],
  'Could not start':['شروع نشد','تعذّر البدء'],
  'Could not open terminal':['ترمینال باز نشد','تعذّر فتح الطرفية'],
  'New session in this project':['جلسه‌ی جدید در این پروژه','جلسة جديدة في هذا المشروع'],
  'New session started in the background':['جلسه‌ی جدید در پس‌زمینه باز شد','بدأت جلسة جديدة في الخلفية'],
  'Cloned — the copy opens in a new terminal tab':['کپی شد — نسخه در یک تب ترمینال جدید باز می‌شود','تم النسخ — تُفتح النسخة في لسان طرفية جديد'],
  'Terminal opened in the background':['ترمینال در پس‌زمینه باز شد','فُتحت الطرفية في الخلفية'],
  'Closed — reopen it from Projects (⌘K)':['بسته شده — از پروژه‌ها دوباره باز کنید (⌘K)','مغلقة — أعد فتحها من المشاريع (⌘K)'],
  'agents':['ایجنت','وكلاء'], 'agent':['ایجنت','وكيل'], 'running':['در حال اجرا','قيد التشغيل'], 'just now':['همین حالا','الآن'], 'done':['تمام‌شده','منتهية'], 'more':['بیشتر','المزيد'], 'All agents of this session':['همه ایجنت‌های این جلسه','كل وكلاء هذه الجلسة'], 'Filter agents…':['فیلتر ایجنت‌ها…','تصفية الوكلاء…'],
  'Projects':['پروژه‌ها','المشاريع'], 'Projects & sessions':['پروژه‌ها و جلسه‌ها','المشاريع والجلسات'],
  'Projects & sessions — new, resume, switch (⌘K)':['پروژه‌ها و جلسه‌ها — جدید، ادامه، جابه‌جایی (⌘K)','المشاريع والجلسات — جديد، استئناف، تبديل (⌘K)'],
  'Search projects and sessions…':['جستجوی پروژه‌ها و جلسه‌ها…','ابحث في المشاريع والجلسات…'],
  'Running now':['در حال اجرا','قيد التشغيل'], 'Recent projects':['پروژه‌های اخیر','المشاريع الأخيرة'],
  'No projects found':['پروژه‌ای پیدا نشد','لم يتم العثور على مشاريع'], 'Sessions':['جلسه‌ها','الجلسات'],
  'New session':['جلسه جدید','جلسة جديدة'], 'Start Claude in this folder (⌘Enter)':['اجرای Claude در این پوشه (⌘Enter)','تشغيل Claude في هذا المجلد (⌘Enter)'],
  'No matching sessions':['جلسه‌ای پیدا نشد','لا توجد جلسات مطابقة'], 'No sessions yet. Start one!':['هنوز جلسه‌ای نیست. یکی شروع کنید!','لا توجد جلسات بعد. ابدأ واحدة!'],
  'Working':['در حال کار','يعمل'], 'Needs you':['منتظر شما','بانتظارك'], 'Open in terminal':['باز در ترمینال','مفتوحة في الطرفية'],
  'Viewing':['در حال مشاهده','قيد العرض'], 'Need a fresh start?':['کار تازه‌ای دارید؟','تحتاج إلى بداية جديدة؟'],
  'Start a new Claude session in this folder.':['یک جلسه جدید Claude در این پوشه شروع کنید.','ابدأ جلسة Claude جديدة في هذا المجلد.'],
  'Untitled session':['جلسه بدون عنوان','جلسة بلا عنوان'], 'View':['مشاهده','عرض'], 'Resume':['ادامه','استئناف'],
  'Go to terminal':['رفتن به ترمینال','الانتقال إلى الطرفية'], 'Opening…':['در حال باز کردن…','جارٍ الفتح…'],
  'Switched to its iTerm2 tab.':['به تب iTerm2 آن رفتید.','تم الانتقال إلى تبويبها في iTerm2.'],
  'Resumed in a new iTerm2 tab.':['در تب جدید iTerm2 ادامه پیدا کرد.','تم الاستئناف في تبويب iTerm2 جديد.'],
  'New session started in a new iTerm2 tab.':['جلسه جدید در تب جدید iTerm2 شروع شد.','بدأت جلسة جديدة في تبويب iTerm2 جديد.'],
  'This project folder no longer exists.':['پوشه این پروژه دیگر وجود ندارد.','مجلد هذا المشروع لم يعد موجودًا.'],
  'to pick':['انتخاب','اختيار'], 'to open':['باز کردن','فتح'], 'new session':['جلسه جدید','جلسة جديدة'],
  'switch project':['تغییر پروژه','تبديل المشروع'], 'to close':['بستن','إغلاق'],
  // sounds
  'Sounds':['صداها','الأصوات'], 'Sound effects':['افکت صوتی','المؤثرات الصوتية'],
  'A soft tone when a session needs your attention':['وقتی جلسه‌ای به توجه شما نیاز دارد، صدای ملایمی پخش می‌شود','نغمة هادئة عندما تحتاج جلسة إلى انتباهك'],
  'Reply finished':['پاسخ تمام شد','اكتمل الرد'], 'Claude finished its turn in a session':['Claude کارش را در یک جلسه تمام کرد','أنهى Claude دوره في جلسة'],
  'Needs your answer':['منتظر پاسخ شما','بانتظار إجابتك'], 'Claude asks a question or wants plan approval':['Claude سؤالی می‌پرسد یا تأیید نقشه را می‌خواهد','يطرح Claude سؤالًا أو يطلب الموافقة على الخطة'],
  'Volume':['بلندی صدا','مستوى الصوت'], 'Sounds are short and soft':['صداها کوتاه و ملایم‌اند','الأصوات قصيرة وهادئة'],
  'When to play':['زمان پخش','متى يُشغَّل'], '“When away” = window in background or another tab':['«وقتی نیستم» = پنجره در پس‌زمینه است یا زبانه دیگری باز است','«عند الغياب» = النافذة في الخلفية أو تبويب آخر مفتوح'],
  'Always':['همیشه','دائمًا'], 'When away':['وقتی نیستم','عند الغياب'], 'Test sound':['پخش آزمایشی','تجربة الصوت'],
  // desktop notifications (js/notify.js)
  'Sounds & notifications':['صدا و اعلان','الأصوات والإشعارات'], 'Desktop notifications':['اعلان دسکتاپ','إشعارات سطح المكتب'],
  'Reply finished, a question, or a permission request':['پایان پاسخ، سؤال یا درخواست اجازه','انتهاء الرد أو سؤال أو طلب إذن'],
  'Only when the window is not focused':['فقط وقتی پنجره فعال نیست','فقط عندما لا تكون النافذة نشطة'],
  'No notification while you are looking at the viewer':['وقتی به نمایشگر نگاه می‌کنید اعلانی نمی‌آید','لا إشعار أثناء نظرك إلى العارض'],
  'This browser cannot show notifications':['این مرورگر نمی‌تواند اعلان نشان دهد','هذا المتصفح لا يدعم الإشعارات'],
  'Notifications are on':['اعلان‌ها روشن شد','تم تشغيل الإشعارات'],
  'Notifications are blocked. Allow them in the browser or System Settings.':['اعلان‌ها مسدود است. در مرورگر یا تنظیمات سیستم اجازه دهید.','الإشعارات محظورة. اسمح بها في المتصفح أو إعدادات النظام.'],
  'Waiting for permission':['منتظر اجازه','بانتظار الإذن'], 'Waiting for you in the terminal':['در ترمینال منتظر شماست','بانتظارك في الطرفية'],
  // permission / question / plan banner (js/ui/permission.js)
  'Waiting for you':['منتظر شماست','بانتظارك'], 'Permission needed':['اجازه لازم است','مطلوب إذن'],
  'Plan ready for review':['نقشه آماده بررسی است','الخطة جاهزة للمراجعة'], 'Claude is asking you':['Claude از شما می‌پرسد','Claude يسألك'],
  'Claude is waiting for you in the terminal':['Claude در ترمینال منتظر شماست','Claude بانتظارك في الطرفية'],
  'Show the plan':['نمایش نقشه','عرض الخطة'], 'Type your answer…':['پاسخ خود را بنویسید…','اكتب إجابتك…'], 'Next':['بعدی','التالي'],
  'Sent':['ارسال شد','أُرسل'], 'Still waiting — try again or go to terminal':['هنوز منتظر است — دوباره امتحان کنید یا به ترمینال بروید','ما زال بالانتظار — حاول مجددًا أو انتقل إلى الطرفية'],
  'Go to this question':['رفتن به این سؤال','الانتقال إلى هذا السؤال'], 'Submit':['ثبت','إرسال'], 'Terminal view':['نمای ترمینال','عرض الطرفية'],
  'Preview':['پیش‌نمایش','معاينة'], 'Add a note to your answer (optional)':['یادداشتی به پاسخ اضافه کنید (اختیاری)','أضف ملاحظة إلى إجابتك (اختياري)'],
  '↑↓ choose · Enter answer · 1–9 · Esc No':['↑↓ انتخاب · Enter پاسخ · ۱–۹ · Esc خیر','↑↓ اختيار · Enter إجابة · 1–9 · Esc لا'],
  '↑↓ choose · Enter answer · 1–9 · Esc cancel':['↑↓ انتخاب · Enter پاسخ · ۱–۹ · Esc انصراف','↑↓ اختيار · Enter إجابة · 1–9 · Esc إلغاء'],
  '↑↓ choose · Space toggle · Enter next · Esc cancel':['↑↓ انتخاب · Space تیک · Enter بعدی · Esc انصراف','↑↓ اختيار · Space تحديد · Enter التالي · Esc إلغاء'],
  'Opening the terminal…':['در حال باز کردن ترمینال…','جارٍ فتح الطرفية…'], 'Terminal is in front ✓':['ترمینال جلو آمد ✓','الطرفية في الواجهة ✓'],
  'The dialog is already closed in the terminal.':['این پنجره در ترمینال بسته شده است.','هذا الحوار مغلق بالفعل في الطرفية.'],
  'The dialog changed in the terminal. Check it again.':['پنجره در ترمینال تغییر کرد. دوباره بررسی کنید.','تغيّر الحوار في الطرفية. تحقّق منه مجددًا.'],
  'This session is not open in a terminal.':['این جلسه در ترمینال باز نیست.','هذه الجلسة غير مفتوحة في طرفية.'],
  'This session is not open in iTerm2.':['این جلسه در iTerm2 باز نیست.','هذه الجلسة غير مفتوحة في iTerm2.'],
  'Thinking…':['در حال فکر کردن…','يفكّر…'], 'Writing…':['در حال نوشتن…','يكتب…'], 'Compacting conversation…':['در حال فشرده‌سازی گفتگو…','جارٍ ضغط المحادثة…'], 'Running':['در حال اجرای','جارٍ تشغيل'],
  'Message Claude…':['پیام به Claude…','رسالة إلى Claude…'], 'Message Claude':['پیام به Claude','رسالة إلى Claude'],
  'Send':['ارسال','إرسال'], 'Send (Enter)':['ارسال (Enter)','إرسال (Enter)'],
  'Enter to send · Shift+Enter new line':['Enter ارسال · Shift+Enter خط جدید','Enter للإرسال · Shift+Enter سطر جديد'],
  'Sending…':['در حال ارسال…','جارٍ الإرسال…'], 'Sent ✓':['ارسال شد ✓','تم الإرسال ✓'],
  'Enter to send · Shift+Enter new line · / commands · ↑ history':['Enter ارسال · Shift+Enter خط جدید · / دستورها · ↑ پیام‌های قبلی','Enter للإرسال · Shift+Enter سطر جديد · / الأوامر · ↑ السجل'],
  'Sending image…':['در حال ارسال تصویر…','جارٍ إرسال الصورة…'], 'No matching command':['دستوری پیدا نشد','لا يوجد أمر مطابق'],
  'Loading commands…':['در حال بارگذاری دستورها…','جارٍ تحميل الأوامر…'], "Couldn't load commands.":['دستورها بارگذاری نشدند.','تعذّر تحميل الأوامر.'], 'Retry':['تلاش دوباره','إعادة المحاولة'],
  'Times you used it':['تعداد دفعاتی که استفاده کرده‌اید','عدد مرات الاستخدام'],
  'Built-in':['داخلی','مدمج'], 'Skill':['مهارت','مهارة'], 'Plugin':['افزونه','إضافة'], 'Project':['پروژه','مشروع'], 'Command':['دستور','أمر'],
  'Remove image':['حذف تصویر','إزالة الصورة'], 'Attach image':['پیوست تصویر','إرفاق صورة'],
  'Attach image (or paste / drop)':['پیوست تصویر (یا چسباندن / کشیدن)','إرفاق صورة (أو لصق / سحب)'],
  'Commands and skills':['دستورها و مهارت‌ها','الأوامر والمهارات'], 'Commands and skills (/)':['دستورها و مهارت‌ها (/)','الأوامر والمهارات (/)'],
  'Default':['پیش‌فرض','الافتراضي'], 'Older versions':['نسخه‌های قدیمی‌تر','الإصدارات الأقدم'],
  'Model':['مدل','النموذج'], 'Thinking':['تفکر','التفكير'], 'Thinking effort':['میزان تفکر','مستوى التفكير'],
  'Low':['کم','منخفض'], 'Medium':['متوسط','متوسط'], 'High':['زیاد','مرتفع'], 'Extra high':['خیلی زیاد','مرتفع جدًا'], 'Max':['حداکثر','أقصى'],
  'Also becomes your default for new sessions.':['برای جلسه‌های جدید هم پیش‌فرض می‌شود.','يصبح أيضًا الافتراضي للجلسات الجديدة.'],
  'Model changed. It is also your default for new sessions now.':['مدل عوض شد. حالا برای جلسه‌های جدید هم پیش‌فرض است.','تم تغيير النموذج. وهو الآن الافتراضي للجلسات الجديدة أيضًا.'],
  'Effort changed. It is also your default for new sessions now.':['میزان تفکر عوض شد. حالا برای جلسه‌های جدید هم پیش‌فرض است.','تم تغيير مستوى التفكير. وهو الآن الافتراضي للجلسات الجديدة أيضًا.'],
  'Up to 8 images per message.':['حداکثر 8 تصویر در هر پیام.','حتى 8 صور لكل رسالة.'],
  'Image too large (max 10 MB).':['تصویر خیلی بزرگ است (حداکثر 10 مگابایت).','الصورة كبيرة جدًا (الحد 10 ميغابايت).'],
  'Only PNG, JPG, GIF or WebP images.':['فقط تصویر PNG، JPG، GIF یا WebP.','فقط صور PNG أو JPG أو GIF أو WebP.'],
  'Drop images to attach':['تصویر را اینجا رها کنید','أفلت الصور لإرفاقها'],
  'Could not find this session’s project folder.':['پوشه‌ی پروژه‌ی این جلسه پیدا نشد.','تعذّر العثور على مجلد مشروع هذه الجلسة.'],
  'This session is open in another terminal app. Send from there, or close it to send from here.':['این جلسه در یک برنامه‌ی ترمینال دیگر باز است. از همان‌جا بفرستید، یا آن را ببندید تا از اینجا بفرستید.','هذه الجلسة مفتوحة في تطبيق طرفية آخر. أرسل من هناك، أو أغلقها لترسل من هنا.'],
  'Still answering your last message in the background. Wait for it to finish.':['هنوز در پس‌زمینه در حال پاسخ به پیام قبلی است. صبر کنید تمام شود.','لا يزال يرد على رسالتك السابقة في الخلفية. انتظر حتى ينتهي.'],
  'Could not find the claude command on this computer.':['دستور claude روی این کامپیوتر پیدا نشد.','تعذّر العثور على أمر claude على هذا الحاسوب.'],
  'Sent ✓ — running in the background':['ارسال شد ✓ — در پس‌زمینه اجرا می‌شود','تم الإرسال ✓ — يعمل في الخلفية'],
  'The viewer server restarted. Reload the page (⌘R).':['سرور نمایشگر دوباره راه‌اندازی شد. صفحه را تازه کنید (⌘R).','أُعيد تشغيل خادم العارض. أعد تحميل الصفحة (⌘R).'],
  'Could not reach the viewer server.':['به سرور نمایشگر دسترسی نیست.','تعذّر الوصول إلى خادم العارض.'], 'UI language':['زبان رابط','لغة الواجهة'],
  // tool rows, chips, agent view (render.js)
  'Agent':['ایجنت','وكيل'], 'Message':['پیام','رسالة'], 'Workflow':['گردش کار','سير عمل'], 'Todos':['کارها','المهام'], 'Stop':['توقف','إيقاف'],
  'Fetch':['دریافت صفحه','جلب صفحة'], 'Search':['جستجو','بحث'], 'bg':['پس‌زمینه','خلفية'],
  'Agent report':['گزارش ایجنت','تقرير الوكيل'], 'Agent message':['پیام ایجنت','رسالة وكيل'], 'Task from lead':['دستور جلسه اصلی','مهمة من الجلسة الرئيسية'],
  'Context compacted — summary of the earlier conversation':['کانتکست فشرده شد — خلاصه گفتگوی قبلی','تم ضغط السياق — ملخص المحادثة السابقة'],
  'No messages yet.':['هنوز پیامی نیست.','لا توجد رسائل بعد.'], '← Main':['→ اصلی','→ الرئيسية'],
  'finished':['تمام‌شده','منتهٍ'], 'idle':['منتظر','خامل'], 'completed':['انجام شد','اكتملت'], 'failed':['ناموفق','فشلت'], 'killed':['متوقف شد','أُوقفت'],
  'New reply':['پاسخ تازه','رد جديد'], 'output tokens':['توکن خروجی','توكن ناتج'], 'tok':['توکن','توكن'], 'Loading':['در حال بارگذاری','جارٍ التحميل'],
  'Image not available':['تصویر در دسترس نیست','الصورة غير متاحة'],
  'Request interrupted by user':['درخواست را متوقف کردید','أوقفتَ الطلب'], 'Request interrupted by user for tool use':['اجرای ابزار را متوقف کردید','أوقفتَ تشغيل الأداة'],
  // built-in slash command descriptions (sent by the server /commands; skill/plugin text stays as written)
  'Start a new conversation (clears the context)':['شروع گفتگوی تازه (کانتکست پاک می‌شود)','بدء محادثة جديدة (يمسح السياق)'],
  'Summarize the conversation to free context':['خلاصه‌کردن گفتگو برای آزاد شدن کانتکست','تلخيص المحادثة لتحرير السياق'],
  'Pick the model':['انتخاب مدل','اختيار النموذج'], 'Set how hard Claude thinks':['تنظیم میزان تفکر Claude','ضبط مستوى تفكير Claude'],
  'Show what fills the context window':['نمایش آنچه پنجره کانتکست را پر کرده','عرض ما يملأ نافذة السياق'],
  'Show token use and cost':['نمایش مصرف توکن و هزینه','عرض استهلاك التوكنات والتكلفة'], 'Resume an older session':['ادامه یک جلسه قدیمی‌تر','استئناف جلسة سابقة'],
  'Create a CLAUDE.md for this project':['ساخت CLAUDE.md برای این پروژه','إنشاء CLAUDE.md لهذا المشروع'], 'Edit memory files':['ویرایش فایل‌های حافظه','تعديل ملفات الذاكرة'],
  'Manage subagents':['مدیریت ساب‌ایجنت‌ها','إدارة الوكلاء الفرعيين'], 'Manage MCP servers':['مدیریت سرورهای MCP','إدارة خوادم MCP'],
  'Allow / deny tool rules':['قانون‌های اجازه / رد ابزارها','قواعد السماح / المنع للأدوات'], 'Version, model, account':['نسخه، مدل، حساب','الإصدار والنموذج والحساب'],
  'List commands':['فهرست دستورها','قائمة الأوامر'], 'Toggle fast mode':['روشن / خاموش کردن حالت سریع','تبديل الوضع السريع'],
  'Review a pull request':['بازبینی یک pull request','مراجعة طلب سحب'], 'Quit Claude Code':['خروج از Claude Code','الخروج من Claude Code'],
  // tabs position: top bar / sidebar (js/sidebar.js)
  'Tabs position':['جای تب‌ها','موضع التبويبات'], 'Session tabs on top or in a side list. Key: B':['تب جلسه‌ها بالا باشد یا در فهرست کناری. کلید B','تبويبات الجلسات في الأعلى أو في قائمة جانبية. المفتاح B'],
  'Top':['بالا','أعلى'], 'Sidebar':['نوار کناری','الشريط الجانبي'], 'Tabs: top / sidebar':['تب‌ها: بالا / کناری','التبويبات: أعلى / جانبي'],
  // theme: system / light / dark ('System' is defined above)
  'Theme':['پوسته','المظهر'], 'Light':['روشن','فاتح'], 'Dark':['تیره','داكن'],
  'System follows your computer’s light / dark mode':['«سیستم» از حالت روشن / تیره رایانه‌تان پیروی می‌کند','«النظام» يتبع الوضع الفاتح / الداكن في جهازك'],
  'Tabs in sidebar':['تب‌ها در نوار کناری','التبويبات في الشريط الجانبي'], 'Tabs on top':['تب‌ها در بالا','التبويبات في الأعلى'],
  'Collapse sidebar':['جمع کردن نوار کناری','طي الشريط الجانبي'], 'Expand sidebar':['باز کردن نوار کناری','توسيع الشريط الجانبي'],
  'Open sessions list':['باز کردن فهرست جلسه‌ها','فتح قائمة الجلسات'], 'Close sessions list':['بستن فهرست جلسه‌ها','إغلاق قائمة الجلسات'],
  'Change color':['تغییر رنگ','تغيير اللون'],
  'Drag to resize · double-click to reset':['بکشید تا اندازه عوض شود · دوبار کلیک برای اندازه اول','اسحب لتغيير الحجم · نقرتان للإعادة'],
  // file modal
  'This file is blocked (outside your home folder or looks like a secret).':['این فایل مسدود است (بیرون از پوشه خانگی است یا شبیه فایل محرمانه است).','هذا الملف محظور (خارج مجلد المنزل أو يبدو ملفًا سريًا).'],
  // session tools: pin / rename / close / archive / delete / export / search (js/sessmeta.js, js/export.js, js/ui/projects.js)
  'Pinned':['سنجاق‌شده','مثبّت'], 'Pin':['سنجاق کردن','تثبيت'], 'Unpin':['برداشتن سنجاق','إلغاء التثبيت'],
  'Rename…':['تغییر نام…','إعادة التسمية…'], 'Rename tab':['تغییر نام تب','إعادة تسمية التبويب'], 'Tab name':['نام تب','اسم التبويب'],
  'Close tab':['بستن تب','إغلاق التبويب'], 'Tab menu':['منوی تب','قائمة التبويب'],
  'Hides the tab — the terminal keeps running':['فقط تب پنهان می‌شود — ترمینال همچنان کار می‌کند','يُخفي التبويب فقط — تبقى الطرفية تعمل'],
  'Right-click: rename, pin, hide, export':['راست‌کلیک: تغییر نام، سنجاق، بستن، خروجی','زر أيمن: إعادة التسمية، التثبيت، الإخفاء، التصدير'],
  'Tab closed':['تب بسته شد','أُغلق التبويب'], 'Undo':['برگرداندن','تراجع'], 'Tab is not visible':['این تب دیده نمی‌شود','هذا التبويب غير ظاهر'],
  'Archive':['بایگانی','أرشفة'], 'Unarchive':['خروج از بایگانی','إلغاء الأرشفة'], 'Archived':['بایگانی‌شده','مؤرشفة'],
  'Hidden':['پنهان','مخفية'], 'Unhide':['نمایش دوباره','إظهار'],
  'Delete…':['حذف…','حذف…'], 'Delete this session?':['این جلسه حذف شود؟','حذف هذه الجلسة؟'], 'Cancel':['انصراف','إلغاء'], 'Move to Trash':['انتقال به سطل زباله','نقل إلى سلة المهملات'],
  'The transcript is moved to the Trash (Trash › claude-sessions). You can put it back from there.':['فایل گفتگو به سطل زباله می‌رود (سطل زباله › claude-sessions). از همان‌جا می‌توانید برش گردانید.','يُنقل ملف المحادثة إلى سلة المهملات (سلة المهملات › claude-sessions). يمكنك استعادته من هناك.'],
  'Moved to Trash — you can restore it from the Trash':['به سطل زباله رفت — از همان‌جا قابل برگرداندن است','نُقلت إلى سلة المهملات — يمكنك استعادتها من هناك'],
  'This session is still open in a terminal. Close it there first.':['این جلسه هنوز در ترمینال باز است. اول آن‌جا ببندیدش.','هذه الجلسة ما زالت مفتوحة في الطرفية. أغلقها هناك أولًا.'],
  'Export…':['خروجی…','تصدير…'], 'Export':['خروجی گرفتن','تصدير'], 'Queued messages':['پیام‌های در صف','الرسائل في الانتظار'], 'Queued':['در صف','في الانتظار'], 'sent together when Claude finishes':['وقتی Claude تمام کند، همه با هم فرستاده می‌شوند','تُرسل معاً عندما ينتهي Claude'], 'Remove from queue':['حذف از صف','إزالة من الانتظار'], 'Send now':['ارسال فوری','أرسل الآن'], 'Session message':['پیام جلسه','رسالة جلسة'], 'Not sent':['ارسال نشد','لم يُرسل'], 'Stop the current answer and send this now':['پاسخ فعلی را متوقف کن و این را همین حالا بفرست','أوقف الإجابة الحالية وأرسل هذه الآن'], 'Stopping the current answer and sending this now…':['پاسخ فعلی متوقف می‌شود و این پیام همین حالا ارسال می‌شود…','جارٍ إيقاف الإجابة الحالية وإرسال هذه الآن…'], 'Queued — it is sent when Claude finishes the current answer':['در صف قرار گرفت — وقتی Claude پاسخ فعلی را تمام کند ارسال می‌شود','في الانتظار — يُرسل عندما ينهي Claude الإجابة الحالية'], 'Export as Markdown':['خروجی Markdown','تصدير Markdown'], 'Export as HTML':['خروجی HTML','تصدير HTML'],
  'Nothing to export yet':['هنوز چیزی برای خروجی نیست','لا يوجد ما يُصدَّر بعد'],
  'Markdown copied to the clipboard':['Markdown در کلیپ‌بورد کپی شد','نُسخ Markdown إلى الحافظة'],
  'Opened in a new window — use ⌘S or Print to save':['در پنجره تازه باز شد — برای ذخیره ⌘S یا چاپ را بزنید','فُتح في نافذة جديدة — احفظه بـ ⌘S أو بالطباعة'],
  'Message is in this session':['پیام در همین جلسه است','الرسالة في هذه الجلسة'],
  'All projects':['همه پروژه‌ها','كل المشاريع'], 'No messages found':['پیامی پیدا نشد','لم يُعثر على رسائل'],
  'Claude':['Claude','Claude'], 'In viewer':['در نمایشگر','في العارض'], 'Search older sessions':['جستجو در جلسه‌های قدیمی‌تر','البحث في الجلسات الأقدم'],
  'Message preview':['پیش‌نمایش پیام','معاينة الرسالة'], 'Back':['برگشت','رجوع'],
  'Find in this session':['جستجو در این جلسه','البحث في هذه الجلسة'], 'Previous match':['مورد قبلی','التطابق السابق'], 'Next match':['مورد بعدی','التطابق التالي'], 'No matches':['موردی نیست','لا تطابق'],
};
// project path chip + "Open folder" menu (js/ui/pathchip.js); paths themselves stay LTR, untranslated
Object.assign(L10N, {
  'Project folder':['پوشه پروژه','مجلد المشروع'],
  'Project folder — copy or open it (⌘⇧O = Finder)':['پوشه پروژه — کپی یا باز کردن (⌘⇧O = Finder)','مجلد المشروع — نسخ أو فتح (⌘⇧O = Finder)'],
  'Copy path':['کپی مسیر','نسخ المسار'], 'Path copied':['مسیر کپی شد','تم نسخ المسار'], 'Could not copy':['کپی نشد','تعذّر النسخ'],
  'Open in Finder':['باز کردن در Finder','فتح في Finder'], 'Open in Terminal':['باز کردن در ترمینال','فتح في الطرفية'],
  'Open in iTerm2':['باز کردن در iTerm2','فتح في iTerm2'],
  'Open in File Explorer':['باز کردن در File Explorer','فتح في مستكشف الملفات'], 'Open in file manager':['باز کردن در مدیر فایل','فتح في مدير الملفات'],
  'Open in Windows Terminal':['باز کردن در Windows Terminal','فتح في Windows Terminal'], 'Open in Command Prompt':['باز کردن در Command Prompt','فتح في موجه الأوامر'],
  'Open in VS Code':['باز کردن در VS Code','فتح في VS Code'], 'Open in Cursor':['باز کردن در Cursor','فتح في Cursor'], 'Open in Zed':['باز کردن در Zed','فتح في Zed'],
  'Show session file':['نمایش فایل جلسه','إظهار ملف الجلسة'],
  'Opened':['باز شد','تم الفتح'],
  'This folder is not a known project.':['این پوشه جزو پروژه‌های شناخته‌شده نیست.','هذا المجلد ليس مشروعًا معروفًا.'],
  'This folder no longer exists.':['این پوشه دیگر وجود ندارد.','هذا المجلد لم يعد موجودًا.'],
  'Session file not found.':['فایل جلسه پیدا نشد.','ملف الجلسة غير موجود.'],
  'This app is not installed.':['این برنامه نصب نیست.','هذا التطبيق غير مثبّت.'],
  'The viewer server restarted. Reload the page (⌘R).':['سرور نمایشگر دوباره راه افتاد. صفحه را تازه کنید (⌘R).','أُعيد تشغيل خادم العارض. أعد تحميل الصفحة (⌘R).'],
  'Could not reach the viewer server.':['به سرور نمایشگر وصل نشد.','تعذّر الوصول إلى خادم العارض.'],
  'Open project folder in Finder':['باز کردن پوشه پروژه در Finder','فتح مجلد المشروع في Finder'],
});
// tool labels inside "Bash ×3" style counters
const trWord = (w, i) => (L10N[w] || [])[i] || w;
// Arabic counted noun: plural for 3-10 (and 2, kept simple), singular otherwise (1, 11+)
const arN = (n, one, many) => { const k=(+n)%100; return n+' '+(k>=2 && k<=10 ? many : one); };
// text with numbers
const L10N_RX = [
  [/^(\d+) tools?$/, ['$1 ابزار', m=>arN(m[1],'أداة','أدوات')]],
  [/^(\d+) calls?$/, ['$1 فراخوانی', m=>arN(m[1],'استدعاء','استدعاءات')]],
  [/^(\d+\+?) new$/, ['$1 جدید','$1 جديدة']],
  [/^↑ ([\d.]+k?) tok$/, ['↑ $1 توکن','↑ $1 توكن']],
  [/^↑ Show (\d+) older \((\d+) hidden\)$/, ['↑ نمایش $1 پیام قدیمی‌تر ($2 پنهان)','↑ عرض $1 أقدم ($2 مخفية)']],
  [/^(\d+) changed lines? marked green$/, ['$1 خط تغییرکرده (سبز)',m=>arN(m[1],'سطر معدّل','أسطر معدّلة')+' باللون الأخضر']],
  [/^(\d+) live sessions$/, ['$1 جلسه فعال', m=>arN(m[1],'جلسة نشطة','جلسات نشطة')]],
  [/^(\d+) sessions?$/, ['$1 جلسه', m=>arN(m[1],'جلسة','جلسات')]],
  [/^(\d+) running$/, ['$1 در حال اجرا','$1 قيد التشغيل']],
  [/^(\d+) lines?$/, ['$1 خط', m=>arN(m[1],'سطر','أسطر')]],
  [/^(.+?) ×(\d+)$/, [m=>trWord(m[1],0)+' ×'+m[2], m=>trWord(m[1],1)+' ×'+m[2]]],
  [/^([\d.]+[kM]?) tok$/, ['$1 توکن','$1 توكن']],
  [/^([\d.]+[kM]?) tok doc$/, ['راهنما $1 توکن','دليل $1 توكن']],
  [/^(\d+) agents?$/, ['$1 ایجنت', m=>arN(m[1],'وكيل','وكلاء')]],
  [/^Could not send: (.+)$/, ['ارسال نشد: $1','تعذّر الإرسال: $1']],
  [/^Could not open: (.+)$/, ['باز نشد: $1','تعذّر الفتح: $1']],
  [/^Could not delete: (.+)$/, ['حذف نشد: $1','تعذّر الحذف: $1']],
  [/^Exported: (.+)$/, ['خروجی گرفته شد: $1','تم التصدير: $1']],
  [/^Preview not available \((.+)\)\.$/, ['پیش‌نمایش در دسترس نیست ($1).','المعاينة غير متاحة ($1).']],
];
function tr(s){
  if (lang==='en' || !s) return s;
  const i = lang==='fa' ? 0 : 1, t = s.trim(); if (!t) return s;
  const hit = L10N[t]; if (hit) return s.replace(t, hit[i]);
  for (const [rx,o] of L10N_RX){ const m=t.match(rx); if (!m) continue;
    const out = typeof o[i]==='function' ? o[i](m) : t.replace(rx,o[i]); return s.replace(t,out); }
  return s;
}
// durations and "time ago" in the UI language; digits stay 0-9 in every language
function durUnits(){ return lang==='fa' ? [' ثانیه',' دقیقه',' ساعت'] : lang==='ar' ? [' ث',' د',' س'] : ['s','m','h']; }
function fmtAgo(sec){
  const d=Math.max(0,Date.now()/1000-sec);
  if (d<60) return tr('just now');
  const [v,u] = d<3600?[d/60,'minute']:d<86400?[d/3600,'hour']:[d/86400,'day'];
  if (lang==='en') return Math.round(v)+u[0];
  try { return '⁧'+new Intl.RelativeTimeFormat(lang+'-u-nu-latn',{numeric:'auto',style:'short'}).format(-Math.round(v),u)+'⁩'; } catch(e){ return Math.round(v)+u[0]; }
}
const I18N_SKIP = '[data-ui], .md, pre, code, script, style, .tab, .lmfile, .flink, textarea, input';
const I18N_ATTR = ['data-tip','aria-label','title','placeholder'];
// UI chrome that sits inside skipped message content (code block header, broken-image note)
const I18N_CHROME = '.codehead, .img-broken';
const i18nSkipped = el => !el.closest(I18N_CHROME) && !!el.closest(I18N_SKIP);
let i18nBusy = false;
function i18nNode(root){
  if (!root || root.nodeType===3){ if (root) i18nText(root); return; }
  if (root.nodeType!==1) return;
  if (!i18nSkipped(root)){
    const w=document.createTreeWalker(root, NodeFilter.SHOW_TEXT|NodeFilter.SHOW_ELEMENT, { acceptNode:n=>
      n.nodeType===1 && n.matches(I18N_SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
    let n=root; do { n.nodeType===3 ? i18nText(n) : i18nAttrs(n); } while ((n=w.nextNode()));
  }
  if (!root.matches(I18N_CHROME)) root.querySelectorAll(I18N_CHROME).forEach(i18nNode);
}
function i18nText(n){
  if (n.parentElement && i18nSkipped(n.parentElement)) return;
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
// first-run welcome (js/ui/welcome.js)
Object.assign(L10N, {
  'Welcome to Claude Perfect UI':['به Claude Perfect UI خوش آمدید','مرحبًا بك في Claude Perfect UI'],
  'Pick your language. You can change everything later in Settings.':['زبان خود را انتخاب کنید. بعداً همه‌چیز را در تنظیمات می‌توانید تغییر دهید.','اختر لغتك. يمكنك تغيير كل شيء لاحقًا من الإعدادات.'],
  'Start':['شروع','ابدأ'],
});
