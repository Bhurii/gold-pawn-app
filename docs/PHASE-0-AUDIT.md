# Phase 0 — Comprehensive Project Audit

ตรวจเมื่อ 3 ธันวาคม 2026 ตามเวลาไทย · Gold Pawn App · `main` @ `ee53643`

## Executive Summary

การติดตามงานหลัง Phase 0 เพิ่ม role/fund guards ใน API การแสดงข้อผิดพลาดแทนยอดศูนย์เมื่ออ่าน Dashboard/รายงานไม่สำเร็จ และเตรียม RPC ให้ธุรกรรมการเงินหลายตารางเป็น atomic ใน migration `0004_atomic_financial_workflows.sql` การ build แอปผ่านแล้ว และ migration ทั้งสี่ไฟล์ผ่านการ apply บน PGlite ในเครื่อง พร้อมทดสอบ workflow จำลองและ rollback เมื่อ notification insert ล้มเหลว แต่ยังไม่ได้ทดสอบกับ Supabase runtime, RLS จริง หรือการเขียนพร้อมกัน การบังคับ session secret และ idempotency ยังเป็นงานถัดไป ผลกระทบกับ Production ไม่ได้ตรวจสอบ

**Confirmed** หมายถึงพบหลักฐานตรงจากซอร์ส การตั้งค่า หรือผลทดสอบ โดยระบุชนิดหลักฐานในแต่ละข้อ **Suspected** หมายถึงผลกระทบขึ้นกับข้อมูลหรือสภาพแวดล้อมที่ยังไม่ได้ยืนยัน **Not Tested** หมายถึงยังไม่มีผลทดสอบสำหรับกรณีนั้น ตัวอย่างจำลองด้านความปลอดภัยเป็นกรณีตรวจการตั้งค่าหรือเงื่อนไขปฏิเสธการเข้าถึงสำหรับชุดทดสอบในอนาคต

## Current Application Overview

- แอปภาษาไทยสำหรับบริหารงานจำนำทอง สินเชื่อ รายได้อื่น และรายงานตามกองทุน รองรับการติดตั้งแบบ PWA
- Git เริ่มต้นที่ `main` ตรงกับ `origin/main` ที่ clone เก็บไว้ และ GitHub API ยืนยัน SHA ของ `main` ตรงกัน รุ่นใน package คือ `0.1.0` ประวัติล่าสุดเน้นตัวเลือกวันที่ การติดตั้งบนมือถือ การค้นหาเลขตั๋วแบบตรง และสรุปรับจำนำใหม่ GitHub API ส่งคืน 0 releases และ 0 tags
- อ่าน `README.md`, `AGENTS.md`, `CLAUDE.md`, `docs/DEPLOYMENT.md`, `docs/SUPABASE_SECURITY.md` และ `.env.example` แล้ว `CLAUDE.md` อ้างกลับไปยัง `AGENTS.md` ไม่พบ handoff แยกหรือ CI workflow ในไฟล์ที่ Git ติดตาม
- พบ lockfile, TypeScript, ESLint, Tailwind/PostCSS, Next config, manifest, service worker และ SQL migrations สี่ไฟล์ มีเพียงไฟล์ตัวอย่าง environment ใน checkout
- [Commit ที่ตรวจบน GitHub](https://github.com/Bhurii/gold-pawn-app/commit/ee53643b463aa543b6f41ef08e1a95f19f2f902d)

## Architecture Overview

Next.js 16.2.2 App Router และ React 19.2.4 ใช้ TypeScript และ Tailwind CSS 4 มี 16 หน้าและ 25 API routes หน้าและคอมโพเนนต์ฝั่ง client เรียก Route Handlers สำหรับงานการเงิน อ่านยอด และจัดการ session ส่วน Route Handlers เรียก Supabase PostgREST ผ่าน service role และบังคับสิทธิ์ในโค้ดโดยอาศัย signed cookie และ fund scope ฝั่งเบราว์เซอร์ยังเรียก Supabase Storage สำหรับสลิปโดยตรง การเข้าสู่ระบบมี PIN ตามบทบาท และอีเมล/รหัสผ่านผ่าน Supabase Auth สำหรับ owner

โมเดลฐานข้อมูลเชื่อมตั๋วจำนำกับดอกเบี้ย สลิป และไถ่ถอน เชื่อมสินเชื่อกับรายการเคลื่อนไหว และแยกรายได้อื่นกับการตั้งค่า Migration มี unique index ของเลขตั๋ว ดัชนีสถานะ/รายการลูก เปิด RLS สำหรับตารางธุรกิจ และเพิ่มการแยกกองทุนกับตาราง audit ใน migrations ถัดมา ตาราง notifications ถูกใช้เก็บการตั้งค่าและข้อมูล Push บางประเภทด้วย ผลของ RLS และ grants ขณะรันจริงยังไม่ได้ตรวจ

OCR ส่งรูปไปยัง Gemini/OpenRouter เมื่อเปิดใช้ ส่วน Web Push ใช้ VAPID และ service worker ฝั่ง client มี sessionStorage cache และฝั่ง server มี memory cache ตาม endpoint และ scope เอกสารระบุ Vercel เป็นสภาพแวดล้อมที่ตั้งใจใช้

## Feature Inventory

| ส่วน | ลำดับงานที่พบจากซอร์ส | สถานะ E2E |
|---|---|---|
| เข้าสู่ระบบ / ตั้งค่า | เลือกบทบาท → PIN หรือ owner email/password → session → งบและเปลี่ยน PIN → logout | Confirmed เฉพาะ owner PIN และ redirect ด้วย mock ส่วนบทบาทอื่นและการตั้งค่ายัง Not Tested |
| Dashboard / ตั๋วจำนำ | เลือกกองทุน → ดูยอด/งานค้าง → ค้นตั๋ว/กรองสถานะ → รายละเอียดและ audit | Confirmed เฉพาะการเปิดหน้าและ API read ด้วย mock ว่าง การคำนวณและค้นหายัง Not Tested |
| รับจำนำ | กรอกข้อมูล/วันที่ หรืออ่านรูปด้วย OCR → แนบสลิป → สร้างตั๋ว → ยืนยันโอน | Confirmed เฉพาะการเปิดฟอร์ม การบันทึกยัง Not Tested |
| ตัดดอก / ต่อดอก / เพิ่มวงเงิน | ค้นตั๋ว → กรอกยอด/วันที่ → บันทึกดอก หรือสร้างตั๋วสืบต่อและปิดตั๋วเดิม | Not Tested |
| ไถ่ถอน | เลือกตั๋ว → บันทึกคำขอ/สลิป → เปิดหน้ายืนยัน → ปิดตั๋ว | Not Tested |
| สินเชื่อ | สร้างสัญญา → เปิดรายละเอียด → รับดอก/ตัดต้น/ปิดบัญชี → แนบหลักฐาน | Not Tested |
| รายได้อื่น / รายงาน | เพิ่มรายได้ → ตรวจ Dashboard และรายงานปี/เดือน → เทียบกับธุรกรรมต้นทาง | Confirmed เฉพาะเปิดรายงานด้วย mock ว่าง การเทียบยอดและบันทึกรายได้ยัง Not Tested |
| PWA / แจ้งเตือน | แนะนำติดตั้ง → เปิดการแจ้งเตือน → รับ Push → กดกลับมายังแอป | Not Tested |

## Build and Test Results

### Dependencies และ Build

| การตรวจ | ผล |
|---|---|
| ติดตั้งจาก lockfile | **Confirmed · ผ่าน** ด้วย Node 24.18.0 / npm 11.16.0 และ `npm ci --ignore-scripts` หลัง retry แบบจำกัด concurrency ติดตั้ง 378 แพ็กเกจ `npm ls --depth=0` ผ่าน การลองครั้งแรกติด DNS ใน sandbox และครั้งถัดมาพบ connection reset |
| Production build และ TypeScript | **Confirmed · ผ่าน** ในรอบล่าสุดด้วย `npm run build -- --webpack` เมื่ออนุญาตเขียน build output ใน workspace: compile, TypeScript และ prerender 17/17 ผ่าน รอบปกติใน sandbox พบ EPERM ตอนสร้างโฟลเดอร์ใน `.next` |
| ESLint | **Confirmed · ไม่ผ่าน** `npm run lint` รายงาน 24 errors และ 38 warnings ดู TD-04 |
| Automated tests ที่มีใน repo | **Confirmed · ไม่พบ suite** `npm test --if-present` จบโดยไม่มี test script หรือ test case ถูกเรียก |
| Dependency advisories | **Confirmed · แก้แล้ว:** อัปเดต Next.js/eslint-config-next เป็น 16.5.0 และ `npm audit fix` อัปเดต transitive dependencies; `npm audit` และ `npm audit --omit=dev` ล่าสุดพบ 0 vulnerabilities |

### Runtime และ Browser

- **Confirmed · เริ่มเซิร์ฟเวอร์ได้** ด้วย `next dev --webpack` และ `next start` จาก production build ทดสอบใน Playwright + Edge ผ่าน production build โดยใช้ PostgREST mock บน localhost ที่คืนเจ้าของจำลองและชุดข้อมูลธุรกิจว่าง
- **Confirmed · กรณีปกติและผิดพลาด** เปิด `/pawns` โดยยังไม่ล็อกอินแล้วถูกส่งไป `/login` Dashboard API ตอบ 401, PIN รูปแบบผิดตอบ 400, PIN ผิดตอบ 401 และแสดงข้อความ, PIN ถูกตอบ 200 และเปิด Dashboard ได้ API ของ Dashboard, ตั๋ว และรายงานตอบ 200
- **Confirmed · Responsive smoke** เปิดรายการตั๋ว รายงาน และฟอร์มรับจำนำที่ viewport 390×844 และรายงานที่ 1280×800 ไม่พบ body ล้นแนวนอนในหน้าที่วัด
- **Confirmed · Console/Network** พบ React #418 สี่ครั้งในรอบทดสอบหลังล็อกอิน ดู UX-02 พบ HTTP 401 ตามกรณี anonymous และ PIN ผิด รวมถึง requests ที่เบราว์เซอร์ยกเลิกระหว่างเปลี่ยนหน้า รอบสุดท้ายไม่มี HTTP 5xx ที่จับได้
- **Not Tested** การบันทึกธุรกรรมจริง การตรวจ RLS/grants ความถูกต้องของยอดจากข้อมูลหลายรายการ การอัปโหลด Storage, OCR, Push, การติดตั้ง PWA บนอุปกรณ์จริง และ screen reader ชุดจำลองรองรับเฉพาะการอ่านและ owner PIN ไม่มี Supabase/Postgres แยกที่ติดตั้งเพื่อทดสอบ schema และ service worker ถูกปิดใน browser context
- **Confirmed · local smoke หลังการแก้รอบนี้:** `/login` และ session จำลองตอบ 200; viewer POST ไปยัง pawn workflow, loans, loan transactions, interest payments, other income และ action records ได้ 403; Dashboard และ report-summary ตอบ 500 เมื่อกำหนด Supabase URL จำลองที่ไม่มีบริการอยู่
- **Not Tested · local UI รอบนี้:** in-app browser เข้าถึง loopback dev server ไม่ได้ จึงตรวจ DOM, browser console และการกดปุ่ม UI รอบล่าสุดไม่ได้; HTTP smoke ไม่แทน browser test

## Identified Bugs

| ID / Severity / สถานะ | ตำแหน่งและหลักฐาน | วิธีจำลอง / ผลกระทบ | แนวทางแก้ / ความซับซ้อน |
|---|---|---|---|
| BUG-01 High · แก้แล้วบางส่วน | `src/app/api/dashboard/route.ts`, `src/app/api/report-summary/route.ts`, `src/app/page.tsx`, `src/app/report/page.tsx` ตรวจ error จาก query ทุกชุดก่อนคำนวณ และหน้าแสดง error/ปุ่มลองใหม่ | เมื่อ query ล้มเหลว API ยกเลิกการสร้างยอดและหน้าไม่แสดงศูนย์เป็นผลสำเร็จโดยเงียบ ๆ การทดสอบจำลองหลังแก้ยังไม่รัน | ปรับรายละเอียด error จาก backend ให้ปลอดภัยและเพิ่ม regression test เมื่อได้รับอนุมัติให้เพิ่ม test suite · ต่ำ |
| BUG-02 High · แก้ใน source · DB Not Tested | `src/app/api/pawn-workflow/route.ts`, `supabase/migrations/0004_atomic_financial_workflows.sql` เปลี่ยน workflow จำนำ/ต่อ/เพิ่มวงเงิน/ไถ่ถอน/ยืนยันให้ใช้ RPC transaction เดียว | จำลองให้ statement ภายใน RPC ล้มเหลวและตรวจ rollback ของทุกตาราง; ยังทดสอบไม่ได้เพราะไม่มี staging/local Postgres ความเสี่ยงคงอยู่จน migration ผ่าน integration test | ทดสอบ migration บน Supabase branch ที่ไม่มีข้อมูล Production และเพิ่ม idempotency สำหรับ retry · สูง |
| BUG-03 High · แก้ใน source · DB Not Tested | `src/app/api/loan-transactions/route.ts`, `supabase/migrations/0004_atomic_financial_workflows.sql` ย้ายการบันทึก ledger/อัปเดตยอด/แจ้งเตือนเข้าฟังก์ชันที่ล็อกแถวสินเชื่อ | รัน concurrent principal payments และ rollback failure test บนฐานข้อมูลจำลอง; ยังไม่ทดสอบจริง ยอด ledger กับยอดคงเหลือจึงยังไม่ยืนยัน | ทดสอบ concurrency, rollback และ retry บนฐานข้อมูลทดสอบ; เพิ่ม idempotency · สูง |
| BUG-04 Medium · Suspected | `src/app/api/dashboard/route.ts:24`, `:31` กรองตารางสัมพันธ์ใน query นับไถ่ถอนโดยไม่มี relation ใน select | ในชุดข้อมูลแยก ใส่รายการรอยืนยันในสองกองทุน แล้วเทียบจำนวนรายกองทุนกับทั้งหมด ตัวนับอาจเป็นศูนย์แม้มีงานค้าง | ระบุ join ให้ตรงกับตัวกรองและเพิ่มเทสต์รายกองทุน · ต่ำ |
| BUG-05 Medium · Suspected | `src/app/api/report-summary/route.ts:64`, `:83` และ `src/app/api/dashboard/route.ts:27` รวมดอกไถ่ถอนโดยไม่กรองสถานะยืนยัน | เปรียบเทียบรายงานก่อน/หลังยืนยันรายการจำลอง หากธุรกิจกำหนดให้รับรู้เมื่อยืนยัน ยอดก่อนยืนยันจะสูงเกินจริง | ยืนยันเกณฑ์รับรู้รายได้กับเจ้าของงานแล้วใช้เงื่อนไขเดียวกันทั้งสองหน้า · กลาง |
| BUG-06 Low · Confirmed (ซอร์ส) · แก้แล้วใน working tree | `src/app/api/dashboard/route.ts:19`; `src/app/api/report-summary/route.ts:35` เคยสร้างขอบเขตวันจากเวลา local/UTC ซึ่งอาจขยับวันได้ | timezone ที่ไม่ใช่ UTC อาจขยับขอบเขตวันที่ได้ | ใช้วันที่ตามเขตเวลา Asia/Bangkok สำหรับวันปัจจุบันและคำนวณวันสิ้นเดือนด้วย UTC calendar day โดยไม่แปลงเวลา · ต่ำ |
| BUG-07 Medium · Confirmed (ซอร์สและภาพหน้าจอ) · แก้แล้วใน working tree | `src/app/pawns/page.tsx:324`, `src/app/loans/page.tsx:209`, `src/app/other-income/page.tsx:146` เคยใช้ `toLocaleDateString('th-TH')` โดยตรง ภาพแนบแสดง `2/12/3112` ข้าง `26/11/2569` | แสดงวันที่ที่เก็บปี พ.ศ. อยู่แล้วเป็นปี 3112; native date inputs ยังขึ้นกับ locale ของ browser | ใช้ formatter กลาง (`src/lib/utils.ts:53-70`), เปลี่ยน native date controls เป็น ThaiDatePicker (`src/components/ThaiDatePicker.tsx:17`), normalize ค่าพ.ศ. จาก OCR/ข้อมูลเดิมเป็น ค.ศ. สำหรับ form และกำหนด Buddhist calendar ชัดเจนสำหรับเวลาที่แสดง · กลาง |

## Security Findings

| ID / Severity / สถานะ | ตำแหน่งและหลักฐาน | วิธีจำลอง / ผลกระทบ | แนวทางแก้ / ความซับซ้อน |
|---|---|---|---|
| SEC-01 High · Confirmed (ซอร์ส) | `src/lib/server/app-session.ts:24` ยอมใช้ค่า public หรือค่าที่กำหนดในซอร์สเป็น fallback ของ signing secret เมื่อไม่มีค่าที่มาก่อน | ตรวจ config validation ในชุดทดสอบที่เว้น private secret แล้วคาดให้ระบบปฏิเสธการเริ่มทำงาน ความน่าเชื่อถือของบทบาทใน session จะเสียไปถ้าระบบเลือก fallback สาธารณะ | บังคับ secret เฉพาะงานและออก session ใหม่เมื่อหมุน secret · กลาง |
| SEC-02 High · แก้แล้วบางส่วน | `src/app/api/pawn-workflow/route.ts`, `src/app/api/interest-payments/route.ts`, `src/app/api/loans/route.ts`, `src/app/api/loan-transactions/route.ts`, `src/app/api/action-records/route.ts`, `src/app/api/other-income/route.ts` ปฏิเสธบทบาท viewer สำหรับการเขียน, ตรวจเจ้าของกองทุนจากแถวจริงก่อน workflow จำนำ, และกรองการอ่านดอกเบี้ยตามกองทุน | ผู้ใช้ viewer ถูกปฏิเสธคำสั่งเขียนด้วย 403 การตรวจ API เชิงลบหลังแก้ยังไม่ได้รัน | ทำรายการ role matrix ให้ครบทุก route และเพิ่ม API tests โดยคง migration เดิม · กลาง |
| SEC-03 High · Suspected | `src/app/api/push/subscribe/route.ts:25`, `src/lib/push-server.ts:359` dispatch ใช้ endpoint ที่บันทึกจากข้อมูล client และพบการตรวจการมีค่า endpoint ที่ route | ใช้ mock outbound ตรวจว่า validator ปฏิเสธ origin ที่ไม่ได้รับอนุญาตก่อนมีการส่ง ผลกระทบขึ้นกับการเปิดใช้ VAPID และนโยบาย egress | จำกัดปลายทาง Web Push ที่รองรับ บังคับ HTTPS ตรวจปลายทางและ redirect และจำกัดสิทธิ์ลงทะเบียน · กลาง |
| SEC-04 Medium · Confirmed (ซอร์ส) | `src/lib/slip-storage.ts:24`, `:33`, `docs/SUPABASE_SECURITY.md:5` uploader คืน public URL ขณะที่เอกสารกำหนด bucket private | ใน fixture ของ Storage ให้ upload สำเร็จและ URL ต้องมีสิทธิ์ชั่วคราว ผู้ใช้มีโอกาสเปิดรูปไม่ได้บน bucket private และการเปิด bucket public ทำให้หลักฐานการเงินเสี่ยงเผยแพร่ | เก็บ object key และออก signed URL หลังตรวจ scope จาก server · สูง |
| SEC-05 Medium · Suspected | `src/components/NotificationBell.tsx:37`, `:156`, `src/lib/auth.ts:85` cache feed ใช้ key เดียวและ logout ฝั่ง client ล้างเฉพาะข้อมูล session หลัก | สลับสองบัญชีจำลองต่างสิทธิ์ในแท็บเดิมและตรวจ UI ก่อนเครือข่ายตอบ อาจมีข้อความของบัญชีเดิมแสดงชั่วคราว | ผูก cache กับตัวตนและกองทุน ล้างข้อมูลอ่อนไหวเมื่อออกหรือเปลี่ยนบัญชี · กลาง |
| SEC-06 Medium · Confirmed (ซอร์ส) | `src/app/api/ocr/route.ts:77`, `:110` ส่งเนื้อหารูปตั๋วให้ผู้ให้บริการภายนอกเมื่อใช้ OCR | ใช้รูปสร้างเองและ stub ตรวจ data flow ตรวจเงื่อนไขอนุมัติการส่งรูปและ retention ก่อนเปิดจริง รูปตั๋วอาจมีข้อมูลลูกค้า | ระบุประเภทข้อมูลและนโยบายผู้ให้บริการ ใช้ข้อมูลเฉพาะที่ต้องอ่าน และเผยตัวเลือกกรอกเอง · กลาง |
| SEC-07 Medium · Confirmed (ซอร์ส) | `src/lib/server/rate-limit.ts:6`, `src/app/api/session/login-pin/route.ts:25` จำกัดความถี่ใน Map ของแต่ละ process | จำลองอินสแตนซ์อิสระสองตัวและทดสอบนโยบายจำกัดรวม ความถี่อาจไม่ถูกบังคับสม่ำเสมอเมื่อ scale หรือ restart | ใช้ shared rate limiter และติดตามเหตุการณ์ยืนยันตัวตนโดยไม่บันทึก PIN · กลาง |
| SEC-08 High · แก้แล้ว · Confirmed (dependency scan) | `package.json:14` และ `package-lock.json` อัปเดต Next.js จาก 16.2.2 เป็น 16.5.0; matching `eslint-config-next` อัปเดตเป็น 16.5.0 | `npm audit` และ `npm audit --omit=dev` หลังอัปเดตผ่าน โดยไม่พบ advisory ที่ค้างใน lockfile; exploitability ของเวอร์ชันก่อนหน้าไม่ได้ทดสอบ | คง lockfile ให้ตรง package manifest และสแกนซ้ำใน CI · ต่ำ |
| SEC-09 High · แก้แล้ว · Confirmed (dependency scan) | `package-lock.json` transitive packages อัปเดตด้วย `npm audit fix` แบบไม่ใช้ `--force` | full/runtime npm audit ล่าสุดพบ 0 vulnerabilities | คงการสแกนใน CI และประเมิน advisory ใหม่ก่อน release · ต่ำ |

[Vercel advisory GHSA-q4gf-8mx6-v5v3](https://github.com/vercel/next.js/security/advisories/GHSA-q4gf-8mx6-v5v3)

## UX/UI Findings

| ID / Severity / สถานะ | ตำแหน่งและหลักฐาน | วิธีจำลอง / ผลกระทบ | แนวทางแก้ / ความซับซ้อน |
|---|---|---|---|
| UX-01 Medium · Confirmed (ซอร์ส) | `src/components/ThaiDatePicker.tsx:70`, `:81`, `:98`, `:142` ปุ่มเปลี่ยนเดือนใช้สัญลักษณ์และไม่ระบุชื่อเพื่อการเข้าถึง ไม่มีสถานะเปิด/ปิดแบบ ARIA หรือโค้ดควบคุมปฏิทินด้วยปุ่มลูกศร | ใช้ Tab, Escape, ลูกศร และ screen reader บนหน้ารับจำนำ/ยืนยันไถ่ถอน ผู้ใช้คีย์บอร์ดต้องไล่ปุ่มจำนวนมากและผู้ใช้ screen reader อาจแยกหน้าที่ปุ่มได้ยาก | เพิ่มชื่อและสถานะที่เข้าถึงได้ ตั้ง focus ขณะเปิด/ปิด และทดสอบพฤติกรรม keyboard · กลาง |
| UX-02 Medium · Confirmed (เบราว์เซอร์) | Browser console แจ้ง React #418 หลังเข้าระบบและเปิดหน้าโดยตรง จุดที่ควรตรวจคือ `src/components/AuthGuard.tsx:10`, `:55` เพราะ initial state อ่าน sessionStorage เฉพาะฝั่งเบราว์เซอร์ สาเหตุระดับคอมโพเนนต์ยังเป็น Suspected | ล็อกอินด้วย owner fixture แล้วเปิด `/pawns` หรือ `/report` โดยตรงในแท็บเดิม การ hydrate ที่ไม่ตรงทำให้ React ต้องสร้างส่วนที่เกี่ยวข้องใหม่ และอาจเกิดการกระพริบหรือเพิ่มเวลาประมวลผล | ทำ initial render ให้ตรงกันระหว่าง server/client แล้ว resolve session ภายหลัง หรือส่ง session เริ่มต้นอย่างสอดคล้อง ทดสอบ reload และ deep link · กลาง |

ตรวจ navigation และ date picker จากซอร์สพร้อม responsive smoke ใน Playwright แล้ว ความสอดคล้องด้านภาพบนอุปกรณ์จริง ระดับ contrast และ screen reader ยังเป็น Not Tested

## แ

| ID / Severity / สถานะ | ตำแหน่งและหลักฐาน | วิธีจำลอง / ผลกระทบ | แนวทางแก้ / ความซับซ้อน |
|---|---|---|---|
| PERF-01 High · Suspected | `src/app/api/report-summary/route.ts:53`, `:127`, `:144`, `:187` อ่านผลหลายชุดและคำนวณยอดใน Node โดยไม่แบ่งหน้า ส่วน `src/app/api/dashboard/route.ts:20`, `:57` มีรูปแบบเดียวกัน | สร้างข้อมูลมากกว่าเพดานแถวที่ตั้งใน Data API แล้วเทียบกับยอดรวมจาก DB ยอดอาจถูกตัดและ latency/หน่วยความจำเพิ่มตามปริมาณข้อมูล | รวมยอดในฐานข้อมูล แบ่งหน้ารายละเอียด และวัด query plan กับชุดข้อมูลจำลอง · สูง |
| PERF-02 Medium · Confirmed (ซอร์ส) | `src/lib/push-server.ts:176`, `:193`, `:216`, `:375` โหลดชุด subscription มาค้นและกระจายงานพร้อมกัน | ใช้ mock สร้างจำนวน subscription หลายระดับ วัดจำนวนแถวและงาน outbound พร้อมกัน เมื่อโตอาจช้า ใช้ทรัพยากรมาก และข้อมูลบางส่วนตกหล่นหากชนเพดานแถว | จัดเก็บ subscription ในตารางที่ค้นตาม key ได้และจำกัด concurrency · กลาง |
| PERF-03 Medium · แก้แล้ว | `src/lib/server/settings-store.ts:158` อ่านงบสามกองทุนพร้อมกันหลังอ่าน settings และ `src/app/api/report-summary/route.ts:53` แคชสรุปรายปีแยกจากรายละเอียดรายเดือน | สลับเดือนภายในปีและกองทุนเดิมใช้สรุปรายปีใน memory cache อายุ 60 วินาที รายละเอียดเดือนยังโหลดใหม่ ยังไม่มีตัวเลข benchmark กับฐานข้อมูลที่มีข้อมูลจริง | วัด TTFB ใน preview ที่มี fixture หลายขนาด · กลาง |

## สถานะการปรับปรุงหลัง Phase 0

`git diff --check`, `npx tsc --noEmit`, production build `npm run build -- --webpack` (compile, TypeScript และ prerender 17/17) และ `npm run lint` ผ่าน โดย lint ไม่มี errors และมี 52 warnings; rule `react-hooks/set-state-in-effect` ตั้งเป็น warning เพราะรูปแบบเดิมใช้ sync state จาก URL, browser และ loading flow ซึ่งยังต้องทยอยทบทวน `npm audit` และ `npm audit --omit=dev` พบ 0 vulnerabilities หลังอัปเดต production-mode local smoke ทดสอบ `/login` 200, session anonymous 401, viewer session 200, viewer writes 403 ใน 6 APIs และ Dashboard/report API ตอบ 500 เมื่อใช้ dummy DB URL ที่ไม่รับการเชื่อมต่อ; migration ผ่าน PGlite local สำหรับ syntax, grants, financial workflows และ rollback แบบจำลอง สำหรับ BUG-07 ทดสอบ helper ด้วยตัวอย่างปี 2026 และ 2569 ซึ่งแสดง 2569 เหมือนกัน และ build ผ่าน; ไม่ได้เปิดดูข้อมูล Production หรือทดสอบ browser DOM/console กับฐานข้อมูลจริง

### สถานะ RPC สำหรับธุรกรรมหลายตาราง

เพิ่ม migration `supabase/migrations/0004_atomic_financial_workflows.sql` และเชื่อม API สำหรับสร้าง/ต่อ/เพิ่มวงเงิน/ขอไถ่ถอน/ยืนยันไถ่ถอน/ยืนยันโอนจำนำ, สร้างสินเชื่อ/บันทึกธุรกรรมสินเชื่อ, บันทึกดอกเบี้ย และบันทึกรายรับอื่น ให้บันทึกข้อมูลหลักกับ notification ภายใน transaction เดียว ฟังก์ชัน RPC เป็น `SECURITY INVOKER` และจำกัด `EXECUTE` ให้ `service_role` ส่วนฟังก์ชันต่อ/เพิ่มวงเงินอ่านยอดและหมายเหตุเดิมจากแถวที่ล็อกในฐานข้อมูล

**Confirmed:** source และ API เรียก RPC ตาม migration; TypeScript ผ่าน; migrations 0001–0004 apply ได้ใน PGlite; RPC สร้าง/ต่อ/เพิ่มวงเงิน/ขอและยืนยันไถ่ถอน/ยืนยันโอน/ดอกเบี้ย/สร้างสินเชื่อ/ชำระต้น/ปิดสินเชื่อ/รายรับอื่นผ่านด้วยข้อมูลจำลอง; ตรวจ grant ให้ `service_role` เรียกได้และ `anon` เรียกไม่ได้; trigger จำลองทำให้ notification insert ล้มเหลวแล้ว pawn insert ถูก rollback

**Not Tested:** PGlite เป็น PostgreSQL จำลองในเครื่อง ไม่ได้ยืนยัน Supabase runtime/RLS หรือ concurrency; ยังไม่ได้ทดสอบการเขียนพร้อมกัน, integration ผ่าน Supabase client/API แบบ end-to-end และ behavior ใน staging ห้ามนำผล local นี้ไปตีความว่า Production พร้อมใช้งานจนกว่าจะตรวจ environment ปลายทางตามกระบวนการที่อนุมัติ

การบันทึกซ้ำจาก client retry ยังไม่มี idempotency key จึงต้องจัดการใน Phase 1B ก่อนพึ่งพา workflow เหล่านี้ในงานจริง
| PERF-04 Medium · Confirmed (ซอร์ส) | `src/app/report/page.tsx:67`, `:90`, `:111` และ `src/app/api/report-summary/route.ts:53` การเลือกเดือนใหม่มี client cache key/request แยกกัน; summary รายปีแชร์ server memory cache 60 วินาที แต่รายละเอียดของเดือนยัง query ใหม่ | เปิดเดือน A แล้ว B ในปีและกองทุนเดียวกัน; รอบแรกของแต่ละเดือนรอ query รายละเอียด ส่วนกลับเข้าเดือนเดิมอาจใช้ sessionStorage cache 60 วินาที | แยกหรือเลื่อนโหลดรายละเอียดรายเดือนจาก summary และวัด response/TTFB ด้วยข้อมูลจำลองก่อนปรับต่อ · กลาง |
| PERF-05 Low · Suspected | `src/app/pawns/page.tsx:138` เรียก prefetch สูงสุด 24 routes จากตั๋ว 8 รายการแรก ส่วนคำขอที่เกิดจริงขึ้นกับ cache และพฤติกรรม router | ใช้ Playwright network throttling เทียบการเปิดหน้าตั๋วและคลิกทันที พร้อมนับ request ตามลำดับเวลา Prefetch อาจแย่งทรัพยากรจากหน้าที่ผู้ใช้กำลังเปิด | วัดก่อนลด prefetch ให้เหลือเส้นทางที่จำเป็น · ต่ำ |

### แผนวัดอาการโหลดช้าจากผู้ใช้

วัดทั้งเปิดรายงานครั้งแรก เปิดซ้ำ และสลับเดือนหรือกองทุนด้วยข้อมูลจำลองหลายขนาด แยกเวลาเริ่มโหลดหน้า เวลา API ตอบกลับ และเวลาที่ตัวเลขพร้อมใช้งาน เก็บ p50/p95 จำนวนคำขอ และขนาด response ในเครือข่ายจำลองหลายระดับ ผล Phase 0 เดิมเป็น smoke test ด้วยข้อมูลธุรกิจว่าง จึงยังไม่มี baseline ที่ใช้ระบุสาเหตุหลักหรือประมาณความเร็วในระบบจริง

## Technical Debt

| ID / Severity / สถานะ | ตำแหน่งและหลักฐาน | วิธีจำลอง / ผลกระทบ | แนวทางแก้ / ความซับซ้อน |
|---|---|---|---|
| TD-01 Medium · Confirmed (ซอร์ส) | `.env.example:1`, `README.md:5`, `src/lib/server/admin.ts:5` คู่มือติดตั้งละ service-role key และไม่อธิบายการบังคับ secret session | ตรวจรายการ env ที่โค้ดอ่านเทียบกับ template ผู้เริ่มต้นตั้งค่าแล้วพบ API ล้มเหลวภายหลัง | ทำบัญชี env แยก public/private, required/optional และตรวจตอนเริ่มระบบ · ต่ำ |
| TD-02 Medium · Confirmed (ซอร์ส) | `src/app/api/pawn-workflow/route.ts:94`, `:166` ต่อดอกและเพิ่มวงเงินทำขั้นตอนบันทึกซ้ำหลายช่วง `src/lib/server/settings-store.ts:48`, `:150` ใช้ notifications เก็บ PIN และงบควบคู่กับการแจ้งเตือน | เทียบสอง workflow ทีละขั้นและตรวจ shape ของข้อมูลตาม type การแก้กฎและ validation มีโอกาสตกบางเส้นทาง | กำหนด state transition กลางและแยกชนิดข้อมูลหลังเพิ่ม regression coverage · สูง |
| TD-03 Low · Confirmed (การค้นซอร์ส) | `package.json:17` มี tesseract.js ติดตั้งโดยตรงและไม่พบการอ้างอิงจาก `src/` | ค้น reference ทั้ง src และเทียบ OCR route ซึ่งเรียก provider ข้างนอก ค่าใช้จ่ายหลักคือภาระติดตั้งและดูแลแพ็กเกจ | ตรวจ build/runtime dependency graph ก่อนพิจารณาถอดในรอบที่อนุมัติ · ต่ำ |
| TD-04 Low · Confirmed (ESLint) | `npm run lint` ผ่านด้วย 0 errors/53 warnings; warning ที่เหลือรวม state synchronization ใน effects, dependency arrays, รูป `<img>` และ unused variables; rule `react-hooks/set-state-in-effect` ถูกตั้งเป็น warning เพื่อไม่ให้ flow เดิมขวาง lint gate | รัน `npm run lint`; warnings ยังชี้พื้นที่ให้ทบทวนด้าน effect dependencies, loading/render churn และ image optimization | ลด warnings ทีละกลุ่มโดยยืนยัน workflow และ browser behavior ก่อน · กลาง |

## Missing Features

| ID / Severity / สถานะ | ตำแหน่งและหลักฐาน | วิธีจำลอง / ผลกระทบ | แนวทางแก้ / ความซับซ้อน |
|---|---|---|---|
| GAP-01 Medium · Confirmed (repo) | `package.json:5` มี dev/build/start/lint ไม่พบไฟล์ test suite หรือ CI workflow ในไฟล์ที่ติดตาม | ตรวจ scripts และ tracked files ทีมไม่มี automated regression gate สำหรับ flow การเงินใน repo นี้ | เพิ่ม fixture สังเคราะห์และทดสอบ role matrix, ธุรกรรม, รายงานและ keyboard ใน CI · สูง |
| GAP-02 Medium · Confirmed (ซอร์ส) | `public/sw.js:3`, `:11`, `:41` มี lifecycle, push และ notification click ไม่พบ fetch handler สำหรับ offline | เปิดแอปที่ติดตั้งในโหมด offline เมื่อทำ runtime test ฟังก์ชัน offline-first ยังไม่มีใน service worker ถ้าธุรกิจต้องใช้ภาคสนามควรกำหนดขอบเขตเพิ่มเติม | ยืนยันความต้องการ offline และแสดงข้อความสถานะเครือข่ายก่อนพิจารณา cache หรือคิวธุรกรรม · กลาง |

## Recommended Improvements

กำหนดบทบาทและสิทธิ์ตาม action/กองทุนให้ครบก่อนย้ายกติกาการเขียนลง transaction รวมถึงทบทวนวิธีแสดงสลิปและข้อมูลที่ส่งออกไปยัง OCR/Push จากนั้นเพิ่ม failure tests และแสดงข้อผิดพลาดใน Dashboard/รายงานให้ผู้ใช้แยกจากยอดศูนย์ได้ ใช้ fixture ที่มีวันที่ข้ามเดือน การบันทึกพร้อมกัน รายการรอยืนยัน และกองทุนหลายกลุ่มเพื่อยืนยันการแก้ไข

## Prioritized Development Roadmap

| ลำดับ | ขอบเขต | เกณฑ์ปิดงาน |
|---|---|---|
| P0 · Phase 1A | Baseline local ที่ทำซ้ำได้, secret, role/fund checks, สลิปและ Push egress | Build/ทดสอบได้ด้วยข้อมูลจำลอง บัญชีจำกัดสิทธิ์และปลายทางที่ไม่อนุญาตถูกปฏิเสธ และผู้มีสิทธิ์เข้าถึงสลิปได้ |
| P0 · Phase 1B | Apply migration ใน staging ที่ใช้ข้อมูลจำลอง, ทดสอบ rollback/concurrency, เพิ่ม idempotency, ตรวจ role matrix | การเขียนล้มเหลว rollback ครบ, concurrent writes ไม่ทำยอดผิด, retry ไม่สร้างรายการซ้ำ |
| P1 · Phase 2 | ความถูกต้องของ Dashboard/รายงาน, timezone, เกณฑ์รับรู้รายได้, aggregate/pagination | ยอดสังเคราะห์ตรงกับข้อมูลอ้างอิงทั้งก่อน/หลังยืนยันและเมื่อเกินเพดานแถว |
| P2 · Phase 3 | Accessibility, responsive/PWA, ลดโค้ดและข้อมูลที่ซ้ำ | ทดสอบ desktop/mobile/keyboard และ PWA ตามรายการที่ยืนยันกับผู้ใช้ |

ทุกระยะหลัง Phase 0 รอการอนุมัติจากเจ้าของโครงการ
