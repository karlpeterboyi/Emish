/**
 * WhatsApp ordering / booking bot (Meta Cloud API)
 * Bilingual: Kiswahili + English (Chagua lugha)
 *
 * User flows:
 *   HI / MENU → language pick (if needed) then main menu
 *   1 / 2 on language screen → Kiswahili / English
 *   LANG / LUGHA → change language anytime
 *   1 SHOP · 2 BOOK · 3 STATUS · 4 HUMAN
 *   ORDER / BOOK / PAY / STATUS commands
 */
import { Router } from 'express';
import { PrismaClient } from '@prisma/client';
import { sendWhatsApp, isWhatsAppConfigured } from '../services/whatsapp.js';

const router = Router();
const prisma = new PrismaClient();

type Lang = 'sw' | 'en';

// Simple in-memory session (use Redis in production multi-instance)
const sessions = new Map<string, { step: string; data: Record<string, any> }>();

function getSession(phone: string) {
  if (!sessions.has(phone)) sessions.set(phone, { step: 'idle', data: {} });
  return sessions.get(phone)!;
}

function langOf(session: { data: Record<string, any> }): Lang {
  return session.data.lang === 'en' ? 'en' : 'sw';
}

async function reply(to: string, text: string) {
  await sendWhatsApp(to, text);
}

const LANG_PICK =
  `*Emish Beauty Spa* ✨\n\n` +
  `*Chagua lugha / Choose language*\n\n` +
  `*1* — Kiswahili\n` +
  `*2* — English\n\n` +
  `Jibu *1* au *2* / Reply *1* or *2*`;

function menuText(lang: Lang): string {
  if (lang === 'en') {
    return (
      `*Emish Beauty Spa* ✨
Welcome! Choose:

*1* — Shop products
*2* — Book a service
*3* — Order / booking status
*4* — Talk to us (human)
*5* — Change language
*6* — Beauty College courses
*7* — Kidogokidogo hadi China

Or type:
ORDER <product>
BOOK <service>
PAY <reference>
CHINA

Dar · Arusha · Dodoma
0672 283 434`
    );
  }
  return (
    `*Emish Beauty Spa* ✨
Karibu! Chagua:

*1* — Nunua bidhaa
*2* — Weka nafasi ya huduma
*3* — Hali ya oda / booking
*4* — Ongea na mhudumu
*5* — Badilisha lugha
*6* — Kozi za Beauty College
*7* — Kidogokidogo hadi China

Au andika:
ORDER <bidhaa>
BOOK <huduma>
PAY <namba>
CHINA

Dar · Arusha · Dodoma
0672 283 434`
  );
}

/** Short UI strings by language */
const T = {
  sw: {
    qty: 'Unataka vipande vingapi? (1–20)',
    qty_bad: 'Tuma idadi kati ya 1 na 20.',
    name: 'Jina lako kamili?',
    address: 'Anwani ya uwasilishaji (mtaa, eneo, mji)?',
    order_fail: 'Imeshindikana kuunda oda. Andika *1* jaribu tena.',
    book_date: 'Tuma tarehe unayotaka: YYYY-MM-DD\nMfano: 2026-12-05',
    book_date_bad: 'Tumia muundo YYYY-MM-DD (mfano: 2026-12-05)',
    no_slots: 'Hakuna nafasi siku hiyo. Tuma tarehe nyingine YYYY-MM-DD',
    slots: (date: string, lines: string) =>
      `Nafasi zinazopatikana ${date}:\n${lines}\n\nJibu saa mfano: 10:00`,
    time_bad: 'Saa si sahihi. Tumia HH:MM mfano 14:30',
    book_name: 'Jina lako kamili kwa booking?',
    book_fail: 'Booking imeshindikana (nafasi inaweza kuwa imejaa). Andika *2* jaribu tena.',
    cat_pick: 'Tuma namba ya kategoria kutoka orodha, au *2* tena.',
    no_svc_cat: (name: string) => `Hakuna huduma katika *${name}* bado. Andika *2* kwa kategoria nyingine.`,
    svc_not_found: 'Huduma haijapatikana. Andika *2* chagua tena.',
    book_confirm_date: (name: string, price: string, mins: number) =>
      `*${name}* — TZS ${price} (${mins} dak)\n\nTuma tarehe: YYYY-MM-DD\nMfano: 2026-12-05`,
    list_hint: (slug: string) =>
      `\n\nJibu:\n• BOOK 1\n• BOOK ${slug}\n• *2* kategoria`,
    more_hint: '\n\nBOOK <namba> · *MORE* · *2* kategoria',
    human:
      'Mhudumu atawasiliana nawe hivi karibuni.\nAu piga / WhatsApp: *0672 283 434*\n\nAsante — Emish Beauty Spa',
    status_hint: 'Tuma: STATUS <namba ya oda au booking>\nMfano: STATUS EB-20261201-XXXX',
    lang_set_sw: 'Lugha: *Kiswahili* ✓\n\n',
    lang_set_en: 'Language: *English* ✓\n\n',
    need_lang: LANG_PICK,
    products_title: '*Bidhaa*\n\n',
    products_footer: '\n\nAndika: ORDER <namba> au ORDER <slug>',
    cats_title: '*Weka nafasi — chagua kategoria*\n\n',
    cats_footer: '\n\nJibu namba (mfano *1*) au:\nCAT massage\n\nKisha chagua huduma.',
    pay_line: 'Lipa (Pesapal · Till · Benki):\n',
    or_pay: 'Au: PAY ',
  },
  en: {
    qty: 'How many units? (1–20)',
    qty_bad: 'Please send a quantity between 1 and 20.',
    name: 'Your full name?',
    address: 'Delivery address (street, area, city)?',
    order_fail: 'Could not create order. Type *1* to try again.',
    book_date: 'Send preferred date as YYYY-MM-DD\nExample: 2026-12-05',
    book_date_bad: 'Use date format YYYY-MM-DD (example: 2026-12-05)',
    no_slots: 'No slots that day. Send another date YYYY-MM-DD',
    slots: (date: string, lines: string) =>
      `Available times on ${date}:\n${lines}\n\nReply with time e.g. 10:00`,
    time_bad: 'Invalid time. Use HH:MM e.g. 14:30',
    book_name: 'Your full name for the booking?',
    book_fail: 'Booking failed (slot may be taken). Type *2* to try again.',
    cat_pick: 'Send a category number from the list, or type *2* again.',
    no_svc_cat: (name: string) => `No services in *${name}* yet. Type *2* for other categories.`,
    svc_not_found: 'Service not found. Type *2* to browse again.',
    book_confirm_date: (name: string, price: string, mins: number) =>
      `*${name}* — TZS ${price} (${mins} min)\n\nSend preferred date as YYYY-MM-DD\nExample: 2026-12-05`,
    list_hint: (slug: string) =>
      `\n\nReply:\n• BOOK 1\n• BOOK ${slug}\n• *2* categories`,
    more_hint: '\n\nBOOK <number> · *MORE* · *2* categories',
    human:
      'A team member will reach you shortly.\nOr call / WhatsApp: *0672 283 434*\n\nThank you — Emish Beauty Spa',
    status_hint: 'Send: STATUS <order-or-booking-number>\nExample: STATUS EB-20261201-XXXX',
    lang_set_sw: 'Lugha: *Kiswahili* ✓\n\n',
    lang_set_en: 'Language: *English* ✓\n\n',
    need_lang: LANG_PICK,
    products_title: '*Products*\n\n',
    products_footer: '\n\nType: ORDER <number> or ORDER <slug>',
    cats_title: '*Book a service — choose category*\n\n',
    cats_footer: '\n\nReply with a number (e.g. *1*) or:\nCAT massage\n\nThen pick a service.',
    pay_line: 'Pay (Pesapal · Till · Bank):\n',
    or_pay: 'Or: PAY ',
  },
} as const;

function tr(lang: Lang) {
  return T[lang];
}

// Meta webhook verification
router.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  const verify = process.env.WHATSAPP_VERIFY_TOKEN || 'emish_verify';
  if (mode === 'subscribe' && token === verify) {
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

router.post('/webhook', async (req, res) => {
  res.sendStatus(200); // ack fast — Meta requires quick 200
  try {
    console.log('[WhatsApp] webhook POST', JSON.stringify(req.body)?.slice(0, 800));

    if (!isWhatsAppConfigured()) {
      console.warn('[WhatsApp] WHATSAPP_TOKEN or WHATSAPP_PHONE_ID missing on server — cannot reply');
    }

    const entry = req.body?.entry?.[0];
    const change = entry?.changes?.[0];
    const value = change?.value;
    const msg = value?.messages?.[0];
    if (!msg) {
      console.log('[WhatsApp] no messages[] in payload (status update?)');
      return;
    }

    const from = String(msg.from || ''); // 255...
    const text = (msg.text?.body || msg.button?.text || msg.interactive?.button_reply?.title || '').trim();
    console.log('[WhatsApp] from=', from, 'text=', text);
    if (!from || !text) return;
    const upper = text.toUpperCase();
    const session = getSession(from);

    // Language change anytime
    if (['LANG', 'LANGUAGE', 'LUGHA', 'CHAGUA LUGHA', '5'].includes(upper) || upper === 'CHANGE LANGUAGE') {
      session.step = 'choose_lang';
      await reply(from, LANG_PICK);
      return;
    }

    // First contact / menu: ask language if not set
    if (['HI', 'HELLO', 'HABARI', 'HABARI YAKO', 'MENU', 'START', 'HELP', '0', 'KARIBU'].includes(upper)) {
      if (!session.data.lang) {
        session.step = 'choose_lang';
        await reply(from, LANG_PICK);
        return;
      }
      session.step = 'idle';
      await reply(from, menuText(langOf(session)));
      return;
    }

    // Language selection step
    if (session.step === 'choose_lang') {
      if (text.trim() === '1' || upper === 'SW' || upper === 'KISWAHILI' || upper === 'SWAHILI') {
        session.data.lang = 'sw';
        session.step = 'idle';
        await reply(from, tr('sw').lang_set_sw + menuText('sw'));
        return;
      }
      if (text.trim() === '2' || upper === 'EN' || upper === 'ENGLISH') {
        session.data.lang = 'en';
        session.step = 'idle';
        await reply(from, tr('en').lang_set_en + menuText('en'));
        return;
      }
      await reply(from, LANG_PICK);
      return;
    }

    // Default language for Tanzania if somehow unset mid-flow
    if (!session.data.lang) session.data.lang = 'sw';
    const L = tr(langOf(session));


    // Active conversation steps take priority over menu numbers (so "2" = qty, not Services)
    if (session.step && session.step !== 'idle') {
      if (session.step === 'order_qty') {
        const qty = parseInt(text, 10);
        if (!qty || qty < 1 || qty > 20) {
          await reply(from, L.qty_bad);
          return;
        }
        session.data.qty = qty;
        session.step = 'order_name';
        await reply(from, L.name);
        return;
      }
      if (session.step === 'order_name') {
        session.data.customerName = text;
        session.step = 'order_address';
        await reply(from, L.address);
        return;
      }
      if (session.step === 'order_address') {
        session.data.address = text;
        session.step = 'idle';
        const d = session.data;
        const total = d.price * d.qty;
        const orderNumber =
          'WA-' +
          new Date().toISOString().slice(0, 10).replace(/-/g, '') +
          '-' +
          Math.random().toString(36).slice(2, 6).toUpperCase();
        try {
          const shippingFee = total >= 50000 ? 0 : 3000;
          const order = await prisma.order.create({
            data: {
              orderNumber,
              customerName: d.customerName,
              customerPhone: from.startsWith('255') ? from : '255' + from.replace(/^0/, ''),
              shippingAddress: d.address,
              shippingCity: d.address.split(',').pop()?.trim() || 'Dar es Salaam',
              subtotal: total,
              shippingFee,
              total: total + shippingFee,
              paymentMethod: 'OTHER',
              paymentStatus: 'PENDING',
              status: 'PENDING',
              items: {
                create: [
                  {
                    productId: d.productId,
                    productName: d.name,
                    quantity: d.qty,
                    unitPrice: d.price,
                    totalPrice: d.price * d.qty,
                  },
                ],
              },
            },
          });
          const appUrl = (process.env.APP_URL || 'https://emish-web.onrender.com').replace(/\/$/, '');
          const payUrl = `${appUrl}/pay.html?order=${encodeURIComponent(order.orderNumber)}&amount=${order.total}`;
          await reply(
            from,
            `✅ Order *${order.orderNumber}*\n` +
              `${d.name} × ${d.qty}\n` +
              `Subtotal: TZS ${total.toLocaleString()}\n` +
              `Delivery: TZS ${shippingFee.toLocaleString()}\n` +
              `*Total: TZS ${order.total.toLocaleString()}*\n\n` +
              `${L.pay_line}${payUrl}\n\n` +
              `${L.or_pay}${order.orderNumber}`
          );
        } catch (e: any) {
          console.error('WA order failed', e);
          await reply(from, L.order_fail);
        }
        return;
      }
      if (session.step === 'book_date') {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
          await reply(from, L.book_date_bad);
          return;
        }
        session.data.date = text;
        const slotsRes = await fetch(
          `http://127.0.0.1:${process.env.PORT || 4000}/api/bookings/slots?date=${text}&serviceSlug=${session.data.slug}`
        ).catch(() => null);
        let slotLines = 'Morning 10:00, 11:00 · Afternoon 14:00, 15:00, 16:00';
        if (slotsRes && slotsRes.ok) {
          const j = await slotsRes.json();
          const slots = j.data?.slots || [];
          if (slots.length) {
            slotLines = slots.slice(0, 12).map((s: any) => s.time).join(', ');
            session.data.available = slots;
          } else {
            await reply(from, L.no_slots);
            return;
          }
        }
        session.step = 'book_time';
        await reply(from, L.slots(text, slotLines));
        return;
      }
      if (session.step === 'book_time') {
        const time = text.trim();
        const date = session.data.date;
        const iso = new Date(`${date}T${time}:00`);
        if (isNaN(iso.getTime())) {
          await reply(from, L.time_bad);
          return;
        }
        session.data.scheduledAt = iso.toISOString();
        session.step = 'book_name';
        await reply(from, L.book_name);
        return;
      }
      if (session.step === 'book_name') {
        session.data.customerName = text;
        session.step = 'idle';
        const d = session.data;
        const bookingNumber =
          'EB-' +
          new Date().toISOString().slice(0, 10).replace(/-/g, '') +
          '-' +
          Math.random().toString(36).slice(2, 6).toUpperCase();
        try {
          const booking = await prisma.booking.create({
            data: {
              bookingNumber,
              serviceId: d.serviceId,
              customerName: d.customerName,
              customerPhone: from.startsWith('255') ? from : '255' + from.replace(/^0/, ''),
              scheduledAt: new Date(d.scheduledAt),
              durationMinutes: d.duration,
              price: d.price,
              status: 'PENDING',
              paymentStatus: 'PENDING',
            },
          });
          const appUrl = (process.env.APP_URL || 'https://emish-web.onrender.com').replace(/\/$/, '');
          const payUrl = `${appUrl}/pay.html?booking=${encodeURIComponent(booking.bookingNumber)}&amount=${booking.price}&type=booking`;
          await reply(
            from,
            `✅ Booking *${booking.bookingNumber}*\n` +
              `${d.name}\n` +
              `When: ${new Date(d.scheduledAt).toLocaleString('en-TZ')}\n` +
              `Amount: TZS ${d.price.toLocaleString()}\n\n` +
              `${L.pay_line}${payUrl}\n\n` +
              `${L.or_pay}${booking.bookingNumber}`
          );
        } catch (e: any) {
          console.error('WA book failed', e);
          await reply(from, L.book_fail);
        }
        return;
      }

      // Browse services by category (must stay above menu 1/2)

      if (session.step === 'course_list') {
        const list = (session.data.lastCourseList || []) as any[];
        const asNum = parseInt(text, 10);
        if (!(String(asNum) === text.trim() && asNum >= 1 && asNum <= list.length)) {
          await reply(
            from,
            langOf(session) === 'en'
              ? 'Reply with a course number from the list (e.g. 1).'
              : 'Jibu namba ya kozi kutoka orodha (mfano 1).'
          );
          return;
        }
        const c = list[asNum - 1];
        session.step = 'course_name';
        session.data = {
          ...session.data,
          courseId: c.id,
          courseSlug: c.slug,
          courseName: c.nameEn,
          coursePrice: c.price,
        };
        await reply(
          from,
          `*${c.nameEn}*\nTZS ${Number(c.price).toLocaleString()} · Miezi ${c.durationMonths}\n\n` +
            (langOf(session) === 'en' ? 'Your full name?' : 'Jina lako kamili?')
        );
        return;
      }

      if (session.step === 'course_name') {
        session.data.customerName = text;
        session.step = 'course_campus';
        await reply(
          from,
          langOf(session) === 'en'
            ? 'Choose campus:\n*1* — Dar es Salaam (Sinza Mori)\n*2* — Arusha\n*3* — Dodoma'
            : 'Chagua chuo:\n*1* — Dar es Salaam (Sinza Mori)\n*2* — Arusha\n*3* — Dodoma'
        );
        return;
      }

      if (session.step === 'course_campus') {
        const map: Record<string, string> = {
          '1': 'Dar es Salaam (Sinza Mori)',
          '2': 'Arusha',
          '3': 'Dodoma',
          DAR: 'Dar es Salaam (Sinza Mori)',
          'DAR ES SALAAM': 'Dar es Salaam (Sinza Mori)',
          SINZA: 'Dar es Salaam (Sinza Mori)',
          ARUSHA: 'Arusha',
          DODOMA: 'Dodoma',
        };
        const campus = map[upper] || map[text.trim()] || (['1', '2', '3'].includes(text.trim()) ? map[text.trim()] : null);
        if (!campus) {
          await reply(
            from,
            langOf(session) === 'en'
              ? 'Reply *1* (Dar), *2* (Arusha) or *3* (Dodoma).'
              : 'Jibu *1* (Dar), *2* (Arusha) au *3* (Dodoma).'
          );
          return;
        }
        session.data.campus = campus;
        session.step = 'idle';
        const d = session.data;
        const enrollmentNumber =
          'EC-' +
          new Date().toISOString().slice(0, 10).replace(/-/g, '') +
          '-' +
          Math.random().toString(36).slice(2, 6).toUpperCase();
        try {
          const enrollment = await prisma.courseEnrollment.create({
            data: {
              enrollmentNumber,
              courseId: d.courseId,
              customerName: d.customerName,
              customerPhone: from.startsWith('255') ? from : '255' + from.replace(/^0/, ''),
              campus: d.campus,
              price: d.coursePrice,
              status: 'PENDING',
              paymentStatus: 'PENDING',
            },
          });
          const appUrl = (process.env.APP_URL || 'https://emish-web.onrender.com').replace(/\/$/, '');
          const payUrl = `${appUrl}/pay.html?booking=${encodeURIComponent(enrollment.enrollmentNumber)}&amount=${enrollment.price}&type=course`;
          await reply(
            from,
            (langOf(session) === 'en'
              ? `✅ Enrollment *${enrollment.enrollmentNumber}*\n${d.courseName}\nCampus: ${d.campus}\nAmount: TZS ${Number(d.coursePrice).toLocaleString()}\n\nPay (Pesapal · Till · Bank):\n`
              : `✅ Usajili *${enrollment.enrollmentNumber}*\n${d.courseName}\nChuo: ${d.campus}\nKiasi: TZS ${Number(d.coursePrice).toLocaleString()}\n\nLipa (Pesapal · Till · Benki):\n`) +
              `${payUrl}\n\nPAY ${enrollment.enrollmentNumber}`
          );
        } catch (e: any) {
          console.error('WA course enroll failed', e);
          await reply(
            from,
            langOf(session) === 'en'
              ? 'Enrollment failed. Type *6* to try again or call 0672 283 434.'
              : 'Usajili umeshindikana. Andika *6* jaribu tena au piga 0672 283 434.'
          );
        }
        return;
      }



      if (session.step === 'china_list') {
        const list = (session.data.lastChinaList || []) as any[];
        const asNum = parseInt(text, 10);
        if (!(String(asNum) === text.trim() && asNum >= 1 && asNum <= list.length)) {
          await reply(from, langOf(session) === 'en' ? 'Reply with a package number.' : 'Jibu namba ya package.');
          return;
        }
        const p = list[asNum - 1];
        session.step = 'china_name';
        session.data = {
          ...session.data,
          chinaPackageId: p.id,
          chinaSlug: p.slug,
          chinaName: p.nameSw || p.nameEn,
          chinaDaily: p.dailyAmount,
          chinaTravel: p.travelBenefit,
        };
        await reply(
          from,
          `*${p.nameSw || p.nameEn}*\nTZS ${Number(p.dailyAmount).toLocaleString()}/siku\nTravel: TZS ${Number(p.travelBenefit).toLocaleString()}\n\n` +
            (langOf(session) === 'en' ? 'Your full name?' : 'Jina lako kamili?')
        );
        return;
      }

      if (session.step === 'china_name') {
        session.data.customerName = text;
        session.step = 'idle';
        const d = session.data;
        const membershipNumber =
          'CK-' +
          new Date().toISOString().slice(0, 10).replace(/-/g, '') +
          '-' +
          Math.random().toString(36).slice(2, 6).toUpperCase();
        try {
          await prisma.chinaMembership.create({
            data: {
              membershipNumber,
              packageId: d.chinaPackageId,
              customerName: d.customerName,
              customerPhone: from.startsWith('255') ? from : '255' + from.replace(/^0/, ''),
              dailyAmount: d.chinaDaily,
              travelBenefit: d.chinaTravel,
              status: 'PENDING',
              paymentStatus: 'PENDING',
            },
          });
          const appUrl = (process.env.APP_URL || 'https://emish-web.onrender.com').replace(/\/$/, '');
          const payUrl = `${appUrl}/pay-china.html?ref=${encodeURIComponent(membershipNumber)}&amount=${d.chinaDaily}&pkg=${encodeURIComponent(d.chinaName)}`;
          await reply(
            from,
            (langOf(session) === 'en'
              ? `✅ Membership *${membershipNumber}*\n${d.chinaName}\nDaily: TZS ${Number(d.chinaDaily).toLocaleString()}\n\nPay via:\n• Mixx by Yas *0718 700 736*\n• NMB *22610039401*\n\nUse reference: ${membershipNumber}\n\nDetails:\n`
              : `✅ Usajili *${membershipNumber}*\n${d.chinaName}\nKutoa: TZS ${Number(d.chinaDaily).toLocaleString()}/siku\n\nLipa:\n• Mixx by Yas *0718 700 736*\n• NMB *22610039401*\n\nKumbukumbu: ${membershipNumber}\n\nMaelezo:\n`) +
              payUrl
          );
        } catch (e: any) {
          console.error('WA china join failed', e);
          await reply(from, langOf(session) === 'en' ? 'Could not register. Type *7* again.' : 'Imeshindikana. Andika *7* tena.');
        }
        return;
      }

      if (session.step === 'svc_cats') {
        const cats =
          session.data.categories ||
          (await prisma.serviceCategory.findMany({ orderBy: { sortOrder: 'asc' } })).map((c) => ({
            id: c.id,
            slug: c.slug,
            name: c.nameEn,
          }));
        const asNum = parseInt(text, 10);
        if (!(String(asNum) === text.trim() && asNum >= 1 && asNum <= cats.length)) {
          await reply(from, L.cat_pick);
          return;
        }
        const cat = cats[asNum - 1];
        const pageSize = 8;
        const services = await prisma.service.findMany({
          where: { isActive: true, categoryId: cat.id },
          orderBy: [{ sortOrder: 'asc' }, { nameEn: 'asc' }],
        });
        if (!services.length) {
          await reply(from, L.no_svc_cat(cat.name));
          return;
        }
        session.step = 'svc_list';
        session.data = {
          ...session.data,
          categoryId: cat.id,
          categoryName: cat.name,
          servicePage: 0,
          lastServiceList: services.map((s) => ({
            id: s.id,
            slug: s.slug,
            nameEn: s.nameEn,
            price: s.price,
            durationMinutes: s.durationMinutes,
          })),
        };
        const page = services.slice(0, pageSize);
        const lines = page.map(
          (s, i) =>
            `*${i + 1}.* *${s.nameEn}*\n  TZS ${s.price.toLocaleString()} · ${s.durationMinutes} min\n  BOOK ${s.slug}`
        );
        const more =
          services.length > pageSize
            ? `\n\nShowing 1–${page.length} of ${services.length}. Type *MORE* for next.`
            : '';
        await reply(
          from,
          `*${cat.name}*\n\n` +
            lines.join('\n\n') +
            more +
            `\n\nReply:\n• BOOK 1\n• BOOK ${page[0]?.slug || 'slug'}\n• *2* categories`
        );
        return;
      }

      if (session.step === 'svc_list') {
        if (upper === 'MORE' && session.data.lastServiceList?.length) {
          const pageSize = 8;
          const list = session.data.lastServiceList as any[];
          let pageIdx = (session.data.servicePage || 0) + 1;
          if (pageIdx * pageSize >= list.length) pageIdx = 0;
          session.data.servicePage = pageIdx;
          const start = pageIdx * pageSize;
          const page = list.slice(start, start + pageSize);
          const lines = page.map(
            (s: any, i: number) =>
              `*${start + i + 1}.* *${s.nameEn}*\n  TZS ${s.price.toLocaleString()} · ${s.durationMinutes} min\n  BOOK ${s.slug}`
          );
          const end = Math.min(start + page.length, list.length);
          await reply(
            from,
            `*${session.data.categoryName || 'Services'}* (${start + 1}–${end} of ${list.length})\n\n` +
              lines.join('\n\n') +
              `\n\nBOOK <number> · *MORE* · *2* categories`
          );
          return;
        }
        // plain number → BOOK n from current category list
        const asNum = parseInt(text, 10);
        const list = (session.data.lastServiceList || []) as any[];
        if (String(asNum) === text.trim() && asNum >= 1 && asNum <= list.length) {
          const hit = list[asNum - 1];
          const service = await prisma.service.findFirst({
            where: { OR: [{ id: hit.id }, { slug: hit.slug }], isActive: true },
          });
          if (!service) {
            await reply(from, L.svc_not_found);
            return;
          }
          session.step = 'book_date';
          session.data = {
            ...session.data,
            serviceId: service.id,
            slug: service.slug,
            name: service.nameEn,
            price: service.price,
            duration: service.durationMinutes,
          };
          await reply(from, L.book_confirm_date(service.nameEn, service.price.toLocaleString(), service.durationMinutes));
          return;
        }
        // otherwise stay on list (user may type BOOK slug)
        if (upper !== 'MORE' && !upper.startsWith('BOOK')) {
          await reply(
            from,
            'Reply *BOOK 1* (or the number), *BOOK <slug>*, *MORE*, or *2* for categories.'
          );
          return;
        }
      }
    }


    if (upper === '1' || upper === 'SHOP' || upper.startsWith('SHOP')) {
      const products = await prisma.product.findMany({
        where: { isActive: true },
        take: 15,
        orderBy: [{ nameEn: 'asc' }],
      });
      // Remember list so ORDER 1..N matches exactly what we showed
      session.data = { ...(session.data || {}), lastProductList: products.map((x) => x.id) };
      const lines = products.map(
        (p, i) => `*${i + 1}.* *${p.nameEn}*\n   TZS ${p.price.toLocaleString()}\n   ORDER ${p.slug}`
      );
      await reply(
        from,
        L.products_title + lines.join('\n\n') + L.products_footer
      );
      return;
    }

    if (upper === '2' || upper === 'BOOK' || upper === 'BOOKING') {
      const cats = await prisma.serviceCategory.findMany({
        orderBy: { sortOrder: 'asc' },
      });
      if (!cats.length) {
        await reply(from, 'No service categories yet. Call 0672 283 434.');
        return;
      }
      session.step = 'svc_cats';
      session.data = { categories: cats.map((c) => ({ id: c.id, slug: c.slug, name: c.nameEn })) };
      const lines = cats.map((c, i) => `*${i + 1}.* ${c.nameEn}${c.nameSw ? ` (${c.nameSw})` : ''}`);
      await reply(
        from,
        L.cats_title +
          lines.join('\n') +
          `\n\nReply with a number (e.g. *1*) or:\nCAT massage\nCAT body-contour\n\nThen pick a service.`
      );
      return;
    }

    // Category pick: number while in svc_cats, or CAT <slug|number>
    if (session.step === 'svc_cats' || upper.startsWith('CAT ')) {
      let catId: string | null = null;
      let catName = '';
      const cats =
        session.data.categories ||
        (
          await prisma.serviceCategory.findMany({ orderBy: { sortOrder: 'asc' } })
        ).map((c) => ({ id: c.id, slug: c.slug, name: c.nameEn }));

      if (upper.startsWith('CAT ')) {
        const rest = text.slice(4).trim().toLowerCase();
        const asNum = parseInt(rest, 10);
        const hit =
          (String(asNum) === rest && cats[asNum - 1]) ||
          cats.find((c: any) => c.slug === rest || c.name.toLowerCase() === rest);
        if (hit) {
          catId = hit.id;
          catName = hit.name;
        }
      } else if (session.step === 'svc_cats') {
        const asNum = parseInt(text, 10);
        if (String(asNum) === text.trim() && asNum >= 1 && asNum <= cats.length) {
          catId = cats[asNum - 1].id;
          catName = cats[asNum - 1].name;
        }
      }

      if (!catId) {
        if (session.step === 'svc_cats') {
          await reply(from, 'Send a category number from the list, or CAT massage');
          return;
        }
      } else {
        const pageSize = 8;
        const services = await prisma.service.findMany({
          where: { isActive: true, categoryId: catId },
          orderBy: [{ sortOrder: 'asc' }, { nameEn: 'asc' }],
        });
        if (!services.length) {
          await reply(from, L.no_svc_cat(catName));
          return;
        }
        session.step = 'svc_list';
        session.data = {
          ...session.data,
          categoryId: catId,
          categoryName: catName,
          servicePage: 0,
          lastServiceList: services.map((s) => ({
            id: s.id,
            slug: s.slug,
            nameEn: s.nameEn,
            price: s.price,
            durationMinutes: s.durationMinutes,
          })),
        };
        const page = services.slice(0, pageSize);
        const lines = page.map(
          (s, i) =>
            `*${i + 1}.* *${s.nameEn}*\n  TZS ${s.price.toLocaleString()} · ${s.durationMinutes} min\n  BOOK ${s.slug}`
        );
        const more =
          services.length > pageSize
            ? `\n\nShowing 1–${page.length} of ${services.length}. Type *MORE* for next page.`
            : '';
        await reply(
          from,
          `*${catName}*\n\n` +
            lines.join('\n\n') +
            more +
            `\n\nReply:\n• BOOK 1  (number on this list)\n• BOOK ${page[0]?.slug || 'slug'}\n• *2* categories again`
        );
        return;
      }
    }

    // MORE — next page of services in category
    if (upper === 'MORE' && session.step === 'svc_list' && session.data.lastServiceList?.length) {
      const pageSize = 8;
      const list = session.data.lastServiceList as any[];
      let pageIdx = (session.data.servicePage || 0) + 1;
      if (pageIdx * pageSize >= list.length) pageIdx = 0; // wrap
      session.data.servicePage = pageIdx;
      const start = pageIdx * pageSize;
      const page = list.slice(start, start + pageSize);
      const lines = page.map(
        (s: any, i: number) =>
          `*${start + i + 1}.* *${s.nameEn}*\n  TZS ${s.price.toLocaleString()} · ${s.durationMinutes} min\n  BOOK ${s.slug}`
      );
      const end = Math.min(start + page.length, list.length);
      await reply(
        from,
        `*${session.data.categoryName || 'Services'}* (${start + 1}–${end} of ${list.length})\n\n` +
          lines.join('\n\n') +
          `\n\nBOOK <number> or BOOK <slug> · *MORE* · *2* categories`
      );
      return;
    }


    if (upper === '3' || upper.startsWith('STATUS')) {
      const ref = text.split(/\s+/)[1];
      if (!ref) {
        await reply(from, L.status_hint);
        return;
      }
      const order = await prisma.order.findUnique({ where: { orderNumber: ref.toUpperCase() } });
      if (order) {
        await reply(
          from,
          `Order *${order.orderNumber}*\nStatus: ${order.status}\nPayment: ${order.paymentStatus}\nTotal: TZS ${order.total.toLocaleString()}`
        );
        return;
      }
      const booking = await prisma.booking.findUnique({
        where: { bookingNumber: ref.toUpperCase() },
        include: { service: true },
      });
      if (booking) {
        const when = booking.scheduledAt.toLocaleString('en-TZ', { timeZone: 'Africa/Dar_es_Salaam' });
        await reply(
          from,
          `Booking *${booking.bookingNumber}*\n${booking.service?.nameEn}\nWhen: ${when}\nStatus: ${booking.status}\nPayment: ${booking.paymentStatus}`
        );
        return;
      }
      await reply(from, langOf(session) === 'en' ? 'Reference not found. Check the number and try again.' : 'Namba haipo. Angalia tena ujaribu.');
      return;
    }

    
    // 6 — Beauty College courses (list → pick → enroll → pay)
    if (upper === '6' || upper === 'COURSES' || upper === 'COURSE' || upper === 'KOZI' || upper === 'COLLEGE') {
      const courses = await prisma.course.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
      });
      if (!courses.length) {
        await reply(
          from,
          langOf(session) === 'en'
            ? 'Courses coming soon. Call 0672 283 434 · 0746 541 544'
            : 'Kozi zinakuja hivi karibuni. Piga 0672 283 434 · 0746 541 544'
        );
        return;
      }
      session.step = 'course_list';
      session.data = {
        ...session.data,
        lastCourseList: courses.map((c) => ({
          id: c.id,
          slug: c.slug,
          nameEn: c.nameEn,
          nameSw: c.nameSw,
          price: c.price,
          durationMonths: c.durationMonths,
        })),
      };
      const lines = courses.map(
        (c, i) =>
          `*${i + 1}.* *${c.nameEn}*\n  TZS ${c.price.toLocaleString()} · Miezi ${c.durationMonths}\n  ${c.nameSw || ''}`
      );
      const foot =
        langOf(session) === 'en'
          ? `\n\nReply with a number (e.g. *1*) to enroll.\nCampuses: Sinza Mori · Arusha · Dodoma`
          : `\n\nJibu namba (mfano *1*) ujiandikishe.\nVyuo: Sinza Mori · Arusha · Dodoma`;
      await reply(
        from,
        (langOf(session) === 'en' ? '*Emish Beauty College — Courses*\n\n' : '*Emish Beauty College — Kozi*\n\n') +
          lines.join('\n\n') +
          foot
      );
      return;
    }


    // 7 — Kidogokidogo hadi China
    if (upper === '7' || upper === 'CHINA' || upper === 'KIDOGO' || upper === 'KIDOGOKIDOGO' || upper.includes('CHINA')) {
      const packages = await prisma.chinaPackage.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
      });
      if (!packages.length) {
        await reply(
          from,
          langOf(session) === 'en'
            ? 'China packages coming soon. Call 0672 283 434'
            : 'Packages za China zinakuja. Piga 0672 283 434'
        );
        return;
      }
      session.step = 'china_list';
      session.data = {
        ...session.data,
        lastChinaList: packages.map((p) => ({
          id: p.id,
          slug: p.slug,
          nameEn: p.nameEn,
          nameSw: p.nameSw,
          dailyAmount: p.dailyAmount,
          travelBenefit: p.travelBenefit,
        })),
      };
      const lines = packages.slice(0, 12).map(
        (p, i) =>
          `*${i + 1}.* *${p.nameSw || p.nameEn}*\n  Kutoa: TZS ${p.dailyAmount.toLocaleString()}/siku\n  Travel: TZS ${p.travelBenefit.toLocaleString()}`
      );
      const more = packages.length > 12 ? `\n\n+${packages.length - 12} more on website` : '';
      const foot =
        langOf(session) === 'en'
          ? `\n\nReply with a number to join.\nPay: Mixx 0718 700 736 or NMB 22610039401\nWeb: https://emish-web.onrender.com/china.html`
          : `\n\nJibu namba ujiunge.\nLipa: Mixx 0718 700 736 au NMB 22610039401\nTovuti: https://emish-web.onrender.com/china.html`;
      await reply(
        from,
        '*Emish · Kidogokidogo hadi China*\n\n' + lines.join('\n\n') + more + foot
      );
      return;
    }

    if (upper === '4') {
      await reply(from, L.human);
      return;
    }


    // ORDER <slug | name | list number>
    if (upper.startsWith('ORDER ')) {
      const rest = text.slice(6).trim();
      // Same sort as the "1 / SHOP" list so numbers match
      const products = await prisma.product.findMany({
        where: { isActive: true },
        orderBy: [{ nameEn: 'asc' }],
        take: 15,
      });
      let product = null as (typeof products)[0] | null;
      const asNum = parseInt(rest, 10);
      if (String(asNum) === rest.trim() && asNum >= 1) {
        // Prefer the exact list we last showed in this chat
        const lastIds: string[] | undefined = session.data?.lastProductList;
        if (lastIds && asNum <= lastIds.length) {
          product = products.find((x) => x.id === lastIds[asNum - 1]) || null;
          if (!product) {
            const byId = await prisma.product.findFirst({
              where: { id: lastIds[asNum - 1], isActive: true },
            });
            product = byId;
          }
        } else if (asNum <= products.length) {
          product = products[asNum - 1];
        }
      }
      if (!product) {
        const slugTry = rest.toLowerCase().replace(/\s+/g, '-');
        product = products.find((x) => x.slug === slugTry) || null;
      }
      if (!product) {
        const q = rest.toLowerCase();
        product =
          products.find((x) => x.nameEn.toLowerCase() === q) ||
          products.find((x) => x.nameEn.toLowerCase().includes(q) || x.slug.includes(q.replace(/\s+/g, '-'))) ||
          null;
      }
      if (!product) {
        await reply(from, 'Product not found. Type *1* to see the list.\nTry: ORDER glow-serum-vitamin-c or ORDER 1');
        return;
      }
      session.step = 'order_qty';
      session.data = { productId: product.id, slug: product.slug, name: product.nameEn, price: product.price };
      await reply(
        from,
        `*${product.nameEn}*\nTZS ${product.price.toLocaleString()}\n\n${L.qty}`
      );
      return;
    }

    if (session.step === 'order_qty') {
      const qty = parseInt(text, 10);
      if (!qty || qty < 1 || qty > 20) {
        await reply(from, L.qty_bad);
        return;
      }
      session.data.qty = qty;
      session.step = 'order_name';
      await reply(from, L.name);
      return;
    }

    if (session.step === 'order_name') {
      session.data.customerName = text;
      session.step = 'order_address';
      await reply(from, L.address);
      return;
    }

    if (session.step === 'order_address') {
      session.data.address = text;
      session.step = 'idle';
      const d = session.data;
      const total = d.price * d.qty;
      // Create order
      const orderNumber =
        'WA-' +
        new Date().toISOString().slice(0, 10).replace(/-/g, '') +
        '-' +
        Math.random().toString(36).slice(2, 6).toUpperCase();
      try {
        const order = await prisma.order.create({
          data: {
            orderNumber,
            customerName: d.customerName,
            customerPhone: from.startsWith('255') ? from : '255' + from.replace(/^0/, ''),
            shippingAddress: d.address,
            shippingCity: d.address.split(',').pop()?.trim() || 'Dar es Salaam',
            subtotal: total,
            shippingFee: total >= 50000 ? 0 : 3000,
            total: total + (total >= 50000 ? 0 : 3000),
            paymentMethod: 'OTHER',
            paymentStatus: 'PENDING',
            status: 'PENDING',
            items: {
              create: [
                {
                  productId: d.productId,
                  productName: d.name,
                  quantity: d.qty,
                  unitPrice: d.price,
                  totalPrice: d.price * d.qty,
                },
              ],
            },
          },
        });
        const appUrl = (process.env.APP_URL || 'https://emish-web.onrender.com').replace(/\/$/, '');
        const payUrl = `${appUrl}/pay.html?order=${encodeURIComponent(order.orderNumber)}&amount=${order.total}`;
        await reply(
          from,
          `✅ Order *${order.orderNumber}* created\n` +
            `${d.name} x${d.qty}\n` +
            `Total: TZS ${order.total.toLocaleString()}\n\n` +
            `Pay here:\n${payUrl}\n\n` +
            `${L.or_pay}${order.orderNumber}`
        );
      } catch (e: any) {
        console.error('WA order failed', e);
        await reply(from, 'Could not create order. Please try the website or call 0672 283 434.');
      }
      return;
    }

    // BOOK <slug | name | list number>
    if (upper.startsWith('BOOK ')) {
      const rest = text.slice(5).trim();
      const allServices = await prisma.service.findMany({
        where: { isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { nameEn: 'asc' }],
      });

      let service = null as (typeof allServices)[0] | null;

      // 1) numeric index from LAST shown list (preferred)
      const asNum = parseInt(rest, 10);
      if (String(asNum) === rest.trim() && asNum >= 1) {
        const last = (session.data.lastServiceList || []) as any[];
        if (last.length && asNum <= last.length) {
          const hit = last[asNum - 1];
          service = allServices.find((s) => s.id === hit.id || s.slug === hit.slug) || null;
        }
        // fallback: global index (avoid if list was category-scoped)
        if (!service && asNum <= allServices.length && !last.length) {
          service = allServices[asNum - 1];
        }
      }

      // 2) exact slug
      if (!service) {
        const slugTry = rest.toLowerCase().replace(/\s+/g, '-');
        service = allServices.find((s) => s.slug === slugTry) || null;
      }

      // 3) name match
      if (!service) {
        const q = rest.toLowerCase();
        service =
          allServices.find((s) => s.nameEn.toLowerCase() === q || s.nameSw?.toLowerCase() === q) ||
          allServices.find(
            (s) =>
              s.nameEn.toLowerCase().includes(q) ||
              (s.nameSw && s.nameSw.toLowerCase().includes(q)) ||
              s.slug.includes(q.replace(/\s+/g, '-'))
          ) ||
          null;
      }

      if (!service) {
        await reply(
          from,
          'Service not found.\n\nUse:\n' +
            '• *2* → pick category → BOOK 3\n' +
            '• BOOK underarm-wax\n' +
            '• BOOK Underarm Wax\n\nType *2* to browse by category.'
        );
        return;
      }

      session.step = 'book_date';
      session.data = {
        ...session.data,
        serviceId: service.id,
        slug: service.slug,
        name: service.nameEn,
        price: service.price,
        duration: service.durationMinutes,
      };
      await reply(from, L.book_confirm_date(service.nameEn, service.price.toLocaleString(), service.durationMinutes));
      return;
    }


    if (session.step === 'book_date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
        await reply(from, 'Use date format YYYY-MM-DD (example: 2026-10-25)');
        return;
      }
      session.data.date = text;
      // fetch slots via internal logic - call prisma
      const slotsRes = await fetch(
        `http://127.0.0.1:${process.env.PORT || 4000}/api/bookings/slots?date=${text}&serviceSlug=${session.data.slug}`
      ).catch(() => null);
      let slotLines = 'Morning 10:00, 11:00 · Afternoon 14:00, 15:00, 16:00';
      if (slotsRes && slotsRes.ok) {
        const j = await slotsRes.json();
        const slots = j.data?.slots || [];
        if (slots.length) {
          slotLines = slots
            .slice(0, 12)
            .map((s: any) => s.time)
            .join(', ');
          session.data.available = slots;
        } else {
          await reply(from, L.no_slots);
          return;
        }
      }
      session.step = 'book_time';
      await reply(from, L.slots(text, slotLines));
      return;
    }

    if (session.step === 'book_time') {
      const time = text.trim();
      const date = session.data.date;
      const iso = new Date(`${date}T${time}:00`);
      if (isNaN(iso.getTime())) {
        await reply(from, L.time_bad);
        return;
      }
      session.data.scheduledAt = iso.toISOString();
      session.step = 'book_name';
      await reply(from, L.book_name);
      return;
    }

    if (session.step === 'book_name') {
      session.data.customerName = text;
      session.step = 'idle';
      const d = session.data;
      const bookingNumber =
        'EB-' +
        new Date().toISOString().slice(0, 10).replace(/-/g, '') +
        '-' +
        Math.random().toString(36).slice(2, 6).toUpperCase();
      try {
        const booking = await prisma.booking.create({
          data: {
            bookingNumber,
            serviceId: d.serviceId,
            customerName: d.customerName,
            customerPhone: from.startsWith('255') ? from : '255' + from.replace(/^0/, ''),
            scheduledAt: new Date(d.scheduledAt),
            durationMinutes: d.duration,
            price: d.price,
            status: 'PENDING',
            paymentStatus: 'PENDING',
          },
        });
        const appUrl = (process.env.APP_URL || 'https://emish-web.onrender.com').replace(/\/$/, '');
        const payUrl = `${appUrl}/pay.html?booking=${encodeURIComponent(booking.bookingNumber)}&amount=${booking.price}&type=booking`;
        await reply(
          from,
          `✅ Booking *${booking.bookingNumber}*\n` +
            `${d.name}\n` +
            `When: ${new Date(d.scheduledAt).toLocaleString('en-TZ')}\n` +
            `Amount: TZS ${d.price.toLocaleString()}\n\n` +
            `Pay to confirm:\n${payUrl}\n\n` +
            `${L.or_pay}${booking.bookingNumber}`
        );
      } catch (e: any) {
        console.error('WA book failed', e);
        await reply(from, L.book_fail);
      }
      return;
    }

    // PAY ref
    if (upper.startsWith('PAY ')) {
      const ref = text.split(/\s+/)[1]?.toUpperCase();
      if (ref.toUpperCase().startsWith('EC-')) {
        const enr = await prisma.courseEnrollment.findUnique({ where: { enrollmentNumber: ref } });
        if (enr) {
          const appUrl = (process.env.APP_URL || 'https://emish-web.onrender.com').replace(/\/$/, '');
          await reply(
            from,
            `Pay course ${ref}:
${appUrl}/pay.html?booking=${encodeURIComponent(ref)}&amount=${enr.price}&type=course`
          );
          return;
        }
      }

      const appUrl = (process.env.APP_URL || 'https://emish-web.onrender.com').replace(/\/$/, '');
      if (ref?.startsWith('EB-')) {
        const b = await prisma.booking.findUnique({ where: { bookingNumber: ref } });
        if (!b) {
          await reply(from, 'Booking not found');
          return;
        }
        await reply(
          from,
          `Pay booking ${ref}:\n${appUrl}/pay.html?booking=${encodeURIComponent(ref)}&amount=${b.price}&type=booking`
        );
        return;
      }
      const o = await prisma.order.findUnique({ where: { orderNumber: ref } });
      if (!o) {
        await reply(from, 'Order not found');
        return;
      }
      await reply(
        from,
        `Pay order ${ref}:\n${appUrl}/pay.html?order=${encodeURIComponent(ref)}&amount=${o.total}`
      );
      return;
    }

    await reply(from, (langOf(session) === 'en' ? "I didn't get that." : 'Sijaelewa.') + '\n\n' + menuText(langOf(session)));
  } catch (err) {
    console.error('[WhatsApp webhook]', err);
  }
});

// Health / config tip
router.get('/status', (_req, res) => {
  res.json({
    success: true,
    configured: isWhatsAppConfigured(),
    verifyTokenSet: Boolean(process.env.WHATSAPP_VERIFY_TOKEN),
    phoneIdSet: Boolean(process.env.WHATSAPP_PHONE_ID && !String(process.env.WHATSAPP_PHONE_ID).includes('your_')),
    tokenSet: Boolean(process.env.WHATSAPP_TOKEN && !String(process.env.WHATSAPP_TOKEN).includes('your_')),
    webhookPath: '/api/whatsapp/webhook',
    webhookUrlHint: 'https://emish-api.onrender.com/api/whatsapp/webhook',
  });
});

/** Admin test: GET /api/whatsapp/test-send?phone=2557...&key=YOUR_WHATSAPP_TEST_KEY */
router.get('/test-send', async (req, res) => {
  const key = String(req.query.key || '');
  const expected = process.env.WHATSAPP_TEST_KEY || process.env.JWT_SECRET || '';
  if (!expected || key !== expected) {
    return res.status(403).json({ success: false, error: 'Forbidden — set WHATSAPP_TEST_KEY and pass ?key=' });
  }
  const phone = String(req.query.phone || process.env.WHATSAPP_ADMIN_PHONE || '');
  if (!phone) {
    return res.status(400).json({ success: false, error: 'phone query required e.g. 255672283434' });
  }
  const ok = await sendWhatsApp(phone, 'Emish test ✅ Bot is working. Reply HI for menu.');
  res.json({
    success: ok,
    to: phone,
    configured: isWhatsAppConfigured(),
    hint: ok
      ? 'Message accepted by Meta — check the phone.'
      : 'Meta rejected send. Check Render logs for Graph API error (token, phone id, or allowed recipients).',
  });
});

export default router;
