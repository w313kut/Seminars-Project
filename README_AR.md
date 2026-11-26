# نظام إدارة الندوات الجامعية — نسخة Production

تم الحفاظ على ملف الواجهة الأصلي (HTML/CSS والتخطيط والألوان والنوافذ) واستبدال طبقة `localStorage` الحساسة بقاعدة Supabase مركزية ومصادقة وصلاحيات خادمية.

## ما أصبح حقيقيًا

- قاعدة PostgreSQL مركزية للندوات والحجوزات والانتظار والحضور.
- حجز مقعد ذري: قيدان فريدان جزئيان يمنعان حجز المقعد أو الرقم الجامعي مرتين حتى مع طلبين متزامنين.
- تسجيل دخول الموظفين عبر Supabase Auth؛ لا توجد كلمات مرور أو service-role key في الواجهة.
- صلاحيات `super_admin` و`admin` و`scanner` مطبقة بسياسات RLS ودوال خادمية.
- QR عشوائي 256-bit؛ لا يُخزن التوكن الخام في القاعدة، بل SHA-256 فقط. تسجيل الحضور ذري ويمنع إعادة الاستخدام.
- إلغاء الحجز يتطلب توكن سري مختلف عن QR.
- Realtime لتحديث الندوات والحجوزات بين الأجهزة.
- Storage لمرفقات PDF/JPG/PNG/PPTX حتى 10MB (يمكن تعديل الحد).
- تصدير Excel، كاميرا QR، حفظ صورة التذكرة، والوضع الليلي.
- PWA وإعداد Netlify/Vercel، ومشروع Capacitor Android.

## الإعداد لأول مرة

1. أنشئ مشروعًا مجانيًا في Supabase.
2. من SQL Editor شغّل الملف `supabase/migrations/202609300001_initial.sql` كاملًا.
3. من Authentication > URL Configuration ضع رابط موقعك في **Site URL**، وأضف روابط Redirect اللازمة.
4. انسخ `.env.example` إلى `.env` وضع Project URL و`anon public key`. مفتاح anon مصمم ليكون عامًا؛ الحماية تأتي من RLS. لا تضع service-role key هنا مطلقًا.
5. أنشئ أول مستخدم من Authentication > Users. أول مستخدم ينشأ بعد migration يصبح `super_admin` تلقائيًا. إذا كان لديك مستخدم قديم، نفذ يدويًا:

   ```sql
   insert into public.profiles(id,email,full_name,role)
   select id,email,'المشرف الرئيسي','super_admin' from auth.users where email='YOUR_EMAIL'
   on conflict(id) do update set role='super_admin';
   ```

6. انشر Edge Function:

   ```bash
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   npx supabase functions deploy manage-user
   ```

   مفاتيح `SUPABASE_URL` و`SUPABASE_ANON_KEY` و`SUPABASE_SERVICE_ROLE_KEY` توفرها بيئة Supabase للوظيفة. لا تنقل service role إلى التطبيق.

7. شغّل محليًا:

   ```bash
   npm install
   npm run dev
   ```

## النشر المجاني للويب

ارفع المجلد إلى GitHub ثم اربطه بـ Netlify أو Vercel، وأضف متغيري `VITE_SUPABASE_URL` و`VITE_SUPABASE_ANON_KEY` في إعدادات الموقع. أمر البناء `npm run build` والمجلد الناتج `dist`. الخطة المجانية مناسبة للبداية، لكنها ذات حدود ولا يمكن ضمان بقائها أو كفايتها بلا حدود.

وفق صفحة تسعير Supabase الرسمية وقت إعداد المشروع (2026-09-30)، تشمل الخطة المجانية 500MB لقاعدة البيانات، و1GB لتخزين الملفات، و5GB نقل بيانات، و50,000 مستخدم نشط شهريًا، و500,000 استدعاء Edge Functions، و2 مليون رسالة Realtime و200 اتصال Realtime متزامن. المشاريع المجانية قد تتوقف بعد أسبوع من عدم النشاط. راجع صفحة التسعير قبل الإطلاق لأن الحدود قابلة للتغيير.

## منع التوقف بسبب عدم النشاط مجانًا

أضيف الملف `.github/workflows/keep-supabase-awake.yml`. وهو ينفذ استعلام مستخدم حقيقيًا إلى جدول الندوات ثلاث مرات يوميًا. تذكر وثائق Supabase أن بضعة طلبات مستخدم لقاعدة البيانات يوميًا تكون عادة كافية لإبعاد المشروع عن الإيقاف التلقائي.

بعد رفع المشروع إلى GitHub:

1. افتح مستودع GitHub ثم **Settings > Secrets and variables > Actions**.
2. أنشئ السر `SUPABASE_URL` وضع رابط مشروع Supabase.
3. أنشئ السر `SUPABASE_ANON_KEY` وضع مفتاح anon العام. لا تستخدم service-role key.
4. افتح تبويب **Actions**، اختر **Keep Supabase active** ثم شغّل **Run workflow** مرة للتأكد من نجاحه.
5. فعّل إشعارات فشل GitHub Actions حتى تعرف إذا تغيّر الرابط أو المفتاح.

مهم: هذا حل مجاني عملي، لكنه لا يستطيع تقديم ضمان مطلق. Supabase تقول إن المشاريع ذات النشاط المنخفض «قد» تتوقف، وإن الترقية إلى Pro هي الطريقة الوحيدة التي تضمن رسميًا عدم الإيقاف بسبب الخمول. كذلك قد توقف GitHub الجداول الزمنية في بعض المستودعات غير النشطة وفق سياساتها؛ لذلك راقب آخر تشغيل دوريًا.

## Android

المشروع يحتوي مجلد Android أصلي مولّد من Capacitor. ثبّت Android Studio وJDK 21، ثم:

```bash
npm install
npm run cap:sync
npm run android
```

من Android Studio اختر **Build > Generate Signed Bundle / APK**. نفس الواجهة تُستخدم داخل التطبيق دون إعادة تصميم. يلزم الإنترنت للبيانات، والكاميرا لمسح QR.

## ما يحتاج خدمة خارجية

- إرسال البريد/Push لم يُزيف: لا تظهر رسالة «تم الإرسال» بلا إرسال. لإضافته فعليًا استخدم Resend/Brevo أو FCM عبر Edge Function، وأدخل مفتاح الخدمة كـ Supabase secret فقط. هذه الخدمات لها خطط مجانية وحدود منفصلة.
- تكلفة البداية يمكن أن تكون 0$ ضمن حدود Supabase وNetlify/Vercel، لكن لا توجد خدمة تضمن مجانيتها الدائمة أو استخدامًا غير محدود.
- قبل الاستخدام الرسمي، راجع سياسة الخصوصية والاحتفاظ ببيانات الطلبة، وخذ نسخة احتياطية دورية.

## اختبار الأمان السريع

- افتح الموقع كزائر وحاول قراءة `bookings`: يجب أن ترفض RLS.
- احجز المقعد نفسه من نافذتين في الوقت ذاته: ينجح طلب واحد فقط.
- امسح QR مرتين: الأولى تسجل الحضور، والثانية ترفضه.
- سجل بحساب scanner وحاول تعديل ندوة: يجب أن ترفض RLS.
