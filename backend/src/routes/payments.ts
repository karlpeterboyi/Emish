import { Router } from 'express';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { AppError } from '../middleware/errorHandler.js';
import * as pesapal from '../services/pesapal.js';
import { sendPaymentSuccess, sendOrderConfirmation, sendBookingPaid } from '../services/sms.js';
import { notifyBookingPaid, notifyAdminBooking } from '../services/whatsapp.js';

const router = Router();
const prisma = new PrismaClient();

// POST /api/payments/initiate
router.post('/initiate', async (req, res, next) => {
  try {
    const { orderNumber } = z.object({ orderNumber: z.string() }).parse(req.body);

    const order = await prisma.order.findUnique({ where: { orderNumber } });
    if (!order) throw new AppError('Order not found', 404);
    if (order.paymentStatus === 'COMPLETED') throw new AppError('Order already paid', 400);

    if (!pesapal.isPesapalConfigured()) {
      const appUrl = (process.env.APP_URL || (process.env.NODE_ENV === 'production' ? 'https://emish-web.onrender.com' : 'http://localhost:3000')).replace(/\/$/, '');
      return res.json({
        success: true,
        demo: true,
        message: 'Pesapal sandbox page (keys not set). Add PESAPAL_CONSUMER_KEY/SECRET for real Pesapal.',
        data: {
          order_tracking_id: 'DEMO-' + order.orderNumber,
          redirect_url: `${appUrl}/pesapal-pay.html?order=${encodeURIComponent(order.orderNumber)}&amount=${order.total}`,
          merchant_reference: order.orderNumber,
          amount: order.total,
        },
      });
    }

    const notificationId = process.env.PESAPAL_IPN_ID || '';
    if (!notificationId) {
      throw new AppError(
        'PESAPAL_IPN_ID missing. Run: npm run pesapal:register-ipn (after setting PESAPAL_IPN_URL)',
        400
      );
    }

    const nameParts = order.customerName.trim().split(/\s+/);
    const result = await pesapal.submitOrder({
      id: order.orderNumber,
      currency: 'TZS',
      amount: order.total,
      description: `Emish Beauty Spa Order ${order.orderNumber}`.slice(0, 100),
      callback_url: (() => {
        const appUrl = (process.env.APP_URL || (process.env.NODE_ENV === 'production' ? 'https://emish-web.onrender.com' : 'http://localhost:3000')).replace(/\/$/, '');
        const base =
          process.env.PESAPAL_CALLBACK_URL ||
          `${appUrl}/payment-callback.html`;
        const sep = base.includes('?') ? '&' : '?';
        return `${base}${sep}order=${encodeURIComponent(order.orderNumber)}`;
      })(),
      notification_id: notificationId,
      billing_address: {
        email_address: order.customerEmail || undefined,
        phone_number: order.customerPhone.startsWith('+')
          ? order.customerPhone
          : order.customerPhone.startsWith('255')
            ? `+${order.customerPhone}`
            : `+255${order.customerPhone.replace(/^0/, '')}`,
        country_code: 'TZ',
        first_name: nameParts[0] || 'Customer',
        last_name: nameParts.slice(1).join(' ') || nameParts[0] || 'Customer',
        line_1: order.shippingAddress,
        city: order.shippingCity,
        state: order.shippingRegion || undefined,
      },
    });

    await prisma.order.update({
      where: { id: order.id },
      data: {
        pesapalTrackingId: result.order_tracking_id,
        pesapalMerchantRef: result.merchant_reference,
      },
    });

    res.json({
      success: true,
      data: {
        order_tracking_id: result.order_tracking_id,
        redirect_url: result.redirect_url,
        merchant_reference: result.merchant_reference,
      },
    });
  } catch (err) {
    next(err);
  }
});


async function markBookingPaid(bookingId: string) {
  const booking = await prisma.booking.update({
    where: { id: bookingId },
    data: {
      paymentStatus: 'COMPLETED',
      status: 'CONFIRMED',
    },
    include: { service: true },
  });

  await prisma.commission.updateMany({
    where: { bookingId, status: 'PENDING' },
    data: { status: 'APPROVED' },
  });

  const when = booking.scheduledAt.toLocaleString('en-TZ', { timeZone: 'Africa/Dar_es_Salaam' });
  const serviceName = booking.service?.nameEn || 'Service';

  await notifyBookingPaid({
    phone: booking.customerPhone,
    bookingNumber: booking.bookingNumber,
    serviceName,
    when,
    amount: booking.price,
    durationMinutes: booking.durationMinutes,
  }).catch(() => {});

  await notifyAdminBooking({
    bookingNumber: booking.bookingNumber,
    serviceName,
    customerName: booking.customerName,
    customerPhone: booking.customerPhone,
    when,
    amount: booking.price,
  }).catch(() => {});

  await sendBookingPaid(
    booking.customerPhone,
    booking.bookingNumber,
    serviceName,
    when,
    booking.price
  ).catch(() => {});

  return booking;
}


async function markCoursePaid(enrollmentId: string) {
  const row = await prisma.courseEnrollment.update({
    where: { id: enrollmentId },
    data: {
      paymentStatus: 'COMPLETED',
      status: 'CONFIRMED',
    },
    include: { course: true },
  });
  console.log('[PAY] course enrollment paid', row.enrollmentNumber, row.course?.nameEn);
  try {
    const { sendWhatsApp, isWhatsAppConfigured } = await import('../services/whatsapp.js');
    if (isWhatsAppConfigured()) {
      await sendWhatsApp(
        row.customerPhone,
        `✅ Malipo yamethibitishwa / Payment confirmed\n` +
          `*${row.enrollmentNumber}*\n` +
          `${row.course?.nameEn || 'Course'}\n` +
          `Campus: ${row.campus}\n` +
          `Amount: TZS ${row.price.toLocaleString()}\n\n` +
          `Emish Beauty College · 0672 283 434`
      );
    }
  } catch (e) {
    console.warn('[PAY] course WA notify failed', e);
  }
  return row;
}

async function markOrderPaid(orderId: string, orderNumber: string, phone: string) {
  const order = await prisma.order.update({
    where: { id: orderId },
    data: {
      paymentStatus: 'COMPLETED',
      status: 'PAID',
      paidAt: new Date(),
    },
  });

  // Approve pending commissions for this order
  await prisma.commission.updateMany({
    where: { orderId, status: 'PENDING' },
    data: { status: 'APPROVED' },
  });

  await sendPaymentSuccess(phone, orderNumber).catch(() => {});
  await sendOrderConfirmation(phone, orderNumber, order.total).catch(() => {});
  return order;
}

// POST /api/payments/ipn — Pesapal webhook (orders AND bookings)
router.post('/ipn', async (req, res) => {
  try {
    const trackingId =
      req.body?.OrderTrackingId ||
      req.body?.orderTrackingId ||
      req.query?.OrderTrackingId ||
      req.query?.orderTrackingId;

    if (!trackingId) {
      console.warn('[IPN] missing OrderTrackingId', req.body, req.query);
      return res.status(400).json({ error: 'Missing OrderTrackingId' });
    }

    const status = await pesapal.getTransactionStatus(String(trackingId));
    const desc = (status.payment_status_description || '').toUpperCase();
    const paid = desc === 'COMPLETED' || desc === 'PAID' || status.status_code === 1;
    const failed = desc === 'FAILED' || desc === 'INVALID';
    const ref = String(status.merchant_reference || req.body?.OrderMerchantReference || req.query?.OrderMerchantReference || '').trim();

    console.log('[IPN]', { trackingId, desc, paid, ref, status_code: status.status_code });

    
    // —— Course enrollments (EC-...) ——
    if (ref && ref.toUpperCase().startsWith('EC-')) {
      const enrollment = await prisma.courseEnrollment.findFirst({
        where: {
          OR: [
            { enrollmentNumber: ref },
            { enrollmentNumber: ref.toUpperCase() },
            ...(trackingId ? [{ pesapalTrackingId: String(trackingId) }] : []),
          ],
        },
      });
      if (enrollment && (desc.includes('COMPLETED') || desc.includes('PAID') || status.payment_status_code === 1 || status.status_code === 1)) {
        await markCoursePaid(enrollment.id);
        console.log('[IPN] course marked paid', enrollment.enrollmentNumber);
        return res.json({ success: true, type: 'course' });
      }
    }

// —— Bookings (merchant ref EB-...) ——
    const booking = await prisma.booking.findFirst({
      where: {
        OR: [
          { pesapalTrackingId: String(trackingId) },
          ...(ref ? [{ bookingNumber: ref }] : []),
          ...(ref.toUpperCase().startsWith('EB-') ? [{ bookingNumber: ref.toUpperCase() }] : []),
        ],
      },
    });

    if (booking) {
      if (paid && booking.paymentStatus !== 'COMPLETED') {
        await markBookingPaid(booking.id);
        console.log('[IPN] booking marked paid', booking.bookingNumber);
      } else if (failed && booking.paymentStatus === 'PENDING') {
        await prisma.booking.update({
          where: { id: booking.id },
          data: { paymentStatus: 'FAILED' },
        });
      }
      return res.json({
        orderNotificationType: 'IPNCHANGE',
        orderTrackingId: trackingId,
        status: 200,
      });
    }

    // —— Product orders ——
    const order = await prisma.order.findFirst({
      where: {
        OR: [
          { pesapalTrackingId: String(trackingId) },
          ...(ref ? [{ orderNumber: ref }] : []),
        ],
      },
    });

    if (order && paid) {
      if (order.paymentStatus !== 'COMPLETED') {
        await markOrderPaid(order.id, order.orderNumber, order.customerPhone);
        console.log('[IPN] order marked paid', order.orderNumber);
      }
    } else if (order && failed) {
      await prisma.order.update({
        where: { id: order.id },
        data: { paymentStatus: 'FAILED' },
      });
    } else if (!order) {
      console.warn('[IPN] no order/booking for', trackingId, ref);
    }

    res.json({
      orderNotificationType: 'IPNCHANGE',
      orderTrackingId: trackingId,
      status: 200,
    });
  } catch (err: any) {
    console.error('[IPN]', err?.message || err);
    res.status(200).json({ status: 200 });
  }
});

// GET IPN (some Pesapal setups use GET)
router.get('/ipn', async (req, res) => {
  req.body = { OrderTrackingId: req.query.OrderTrackingId || req.query.orderTrackingId };
  return (router as any).handle(
    { ...req, method: 'POST', url: '/ipn' } as any,
    res,
    () => {}
  );
});

// GET /api/payments/status/:orderNumber
router.get('/status/:orderNumber', async (req, res, next) => {
  try {
    const order = await prisma.order.findUnique({
      where: { orderNumber: req.params.orderNumber },
      select: {
        orderNumber: true,
        paymentStatus: true,
        status: true,
        total: true,
        paidAt: true,
        pesapalTrackingId: true,
      },
    });
    if (!order) throw new AppError('Order not found', 404);

    // Optionally refresh from Pesapal if still pending
    if (order.pesapalTrackingId && order.paymentStatus === 'PENDING' && pesapal.isPesapalConfigured()) {
      try {
        const st = await pesapal.getTransactionStatus(order.pesapalTrackingId);
        const desc = (st.payment_status_description || '').toUpperCase();
        if (desc === 'COMPLETED' || st.status_code === 1) {
          const full = await prisma.order.findUnique({ where: { orderNumber: order.orderNumber } });
          if (full) {
            await markOrderPaid(full.id, full.orderNumber, full.customerPhone);
            order.paymentStatus = 'COMPLETED';
            order.status = 'PAID';
          }
        }
      } catch {
        /* ignore */
      }
    }

    res.json({ success: true, data: order });
  } catch (err) {
    next(err);
  }
});

// Demo: mark paid without Pesapal (local testing only)
router.post('/demo-complete', async (req, res, next) => {
  try {
    if (process.env.NODE_ENV === 'production') {
      throw new AppError('Not available in production', 403);
    }
    const body = z
      .object({
        orderNumber: z.string().optional(),
        bookingNumber: z.string().optional(),
      })
      .parse(req.body);

    if (body.bookingNumber) {
      const booking = await prisma.booking.findUnique({ where: { bookingNumber: body.bookingNumber } });
      if (!booking) throw new AppError('Booking not found', 404);
      await markBookingPaid(booking.id);
      return res.json({ success: true, message: 'Booking marked paid (demo)', type: 'booking' });
    }

    if (body.orderNumber) {
      const order = await prisma.order.findUnique({ where: { orderNumber: body.orderNumber } });
      if (!order) throw new AppError('Order not found', 404);
      await markOrderPaid(order.id, order.orderNumber, order.customerPhone);
      return res.json({ success: true, message: 'Order marked paid (demo)', type: 'order' });
    }

    throw new AppError('orderNumber or bookingNumber required', 400);
  } catch (err) {
    next(err);
  }
});

// POST /api/payments/initiate-booking
router.post('/initiate-booking', async (req, res, next) => {
  try {
    const { bookingNumber } = z.object({ bookingNumber: z.string() }).parse(req.body);
    const booking = await prisma.booking.findUnique({
      where: { bookingNumber },
      include: { service: true },
    });
    if (!booking) throw new AppError('Booking not found', 404);
    if (booking.paymentStatus === 'COMPLETED') throw new AppError('Booking already paid', 400);

    const appUrl = (process.env.APP_URL || (process.env.NODE_ENV === 'production' ? 'https://emish-web.onrender.com' : 'http://localhost:3000')).replace(/\/$/, '');

    if (!pesapal.isPesapalConfigured()) {
      return res.json({
        success: true,
        demo: true,
        message: 'Pesapal sandbox (keys not set)',
        data: {
          order_tracking_id: 'DEMO-' + booking.bookingNumber,
          redirect_url: `${appUrl}/pesapal-pay.html?booking=${encodeURIComponent(booking.bookingNumber)}&amount=${booking.price}&type=booking`,
          merchant_reference: booking.bookingNumber,
          amount: booking.price,
        },
      });
    }

    const notificationId = process.env.PESAPAL_IPN_ID || '';
    if (!notificationId) {
      throw new AppError('PESAPAL_IPN_ID missing', 400);
    }

    const nameParts = booking.customerName.trim().split(/\s+/);
    const result = await pesapal.submitOrder({
      id: booking.bookingNumber,
      currency: 'TZS',
      amount: booking.price,
      description: `Emish booking ${booking.bookingNumber} - ${booking.service?.nameEn || 'Service'}`.slice(0, 100),
      callback_url: (() => {
        const base =
          process.env.PESAPAL_CALLBACK_URL ||
          `${appUrl}/payment-callback.html`;
        const sep = base.includes('?') ? '&' : '?';
        return `${base}${sep}booking=${encodeURIComponent(booking.bookingNumber)}`;
      })(),
      notification_id: notificationId,
      billing_address: {
        email_address: booking.customerEmail || undefined,
        phone_number: booking.customerPhone.startsWith('+')
          ? booking.customerPhone
          : booking.customerPhone.startsWith('255')
            ? `+${booking.customerPhone}`
            : `+255${booking.customerPhone.replace(/^0/, '')}`,
        country_code: 'TZ',
        first_name: nameParts[0] || 'Customer',
        last_name: nameParts.slice(1).join(' ') || nameParts[0] || 'Customer',
        line_1: 'Emish Beauty Spa',
        city: 'Dar es Salaam',
      },
    });

    await prisma.booking.update({
      where: { id: booking.id },
      data: {
        pesapalTrackingId: result.order_tracking_id,
        pesapalMerchantRef: result.merchant_reference || booking.bookingNumber,
      },
    });

    res.json({
      success: true,
      data: {
        order_tracking_id: result.order_tracking_id,
        redirect_url: result.redirect_url,
        merchant_reference: result.merchant_reference,
      },
    });
  } catch (err) {
    next(err);
  }
});

// GET payment status for booking
router.get('/booking-status/:bookingNumber', async (req, res, next) => {
  try {
    let booking = await prisma.booking.findUnique({
      where: { bookingNumber: req.params.bookingNumber },
      include: { service: true },
    });
    if (!booking) throw new AppError('Booking not found', 404);

    // Refresh from Pesapal if still pending (callback may arrive before IPN)
    if (
      booking.paymentStatus === 'PENDING' &&
      pesapal.isPesapalConfigured() &&
      booking.pesapalTrackingId
    ) {
      try {
        const st = await pesapal.getTransactionStatus(booking.pesapalTrackingId);
        const desc = (st.payment_status_description || '').toUpperCase();
        if (desc === 'COMPLETED' || desc === 'PAID' || st.status_code === 1) {
          await markBookingPaid(booking.id);
          booking = await prisma.booking.findUnique({
            where: { id: booking.id },
            include: { service: true },
          }) as typeof booking;
        }
      } catch (e: any) {
        console.warn('[booking-status] pesapal refresh', e?.message || e);
      }
    }

    res.json({
      success: true,
      data: {
        bookingNumber: booking!.bookingNumber,
        paymentStatus: booking!.paymentStatus,
        status: booking!.status,
        price: booking!.price,
        scheduledAt: booking!.scheduledAt,
        service: booking!.service?.nameEn,
      },
    });
  } catch (err) {
    next(err);
  }
});


// POST /api/payments/confirm — client callback helper (order or booking)
router.post('/confirm', async (req, res, next) => {
  try {
    const body = z
      .object({
        orderTrackingId: z.string().optional(),
        merchantReference: z.string().optional(),
        bookingNumber: z.string().optional(),
        orderNumber: z.string().optional(),
      })
      .parse(req.body);

    const trackingId = body.orderTrackingId;
    const ref = (body.merchantReference || body.bookingNumber || body.orderNumber || '').trim();

    if (trackingId && pesapal.isPesapalConfigured()) {
      const st = await pesapal.getTransactionStatus(trackingId);
      const desc = (st.payment_status_description || '').toUpperCase();
      const paid = desc === 'COMPLETED' || desc === 'PAID' || st.status_code === 1;
      const mref = String(st.merchant_reference || ref || '');

      if (paid) {
        if (mref.toUpperCase().startsWith('EC-') || (ref && ref.toUpperCase().startsWith('EC-'))) {
          const en = await prisma.courseEnrollment.findFirst({
            where: {
              OR: [
                { enrollmentNumber: mref || ref },
                { pesapalTrackingId: trackingId },
              ],
            },
          });
          if (en && en.paymentStatus !== 'COMPLETED') await markCoursePaid(en.id);
          const enrollment = await prisma.courseEnrollment.findFirst({
            where: { OR: [{ enrollmentNumber: mref || ref }, { pesapalTrackingId: trackingId }] },
          });
          return res.json({
            success: true,
            type: 'course',
            data: {
              ref: enrollment?.enrollmentNumber,
              paymentStatus: enrollment?.paymentStatus,
              status: enrollment?.status,
            },
          });
        }

        if (mref.toUpperCase().startsWith('EB-') || (ref && ref.toUpperCase().startsWith('EB-'))) {
          const b = await prisma.booking.findFirst({
            where: {
              OR: [
                { bookingNumber: mref || ref },
                { pesapalTrackingId: trackingId },
              ],
            },
          });
          if (b && b.paymentStatus !== 'COMPLETED') await markBookingPaid(b.id);
          const booking = await prisma.booking.findFirst({
            where: { OR: [{ bookingNumber: mref || ref }, { pesapalTrackingId: trackingId }] },
          });
          return res.json({
            success: true,
            type: 'booking',
            data: {
              ref: booking?.bookingNumber,
              paymentStatus: booking?.paymentStatus,
              status: booking?.status,
            },
          });
        }

        const o = await prisma.order.findFirst({
          where: {
            OR: [{ orderNumber: mref || ref }, { pesapalTrackingId: trackingId }],
          },
        });
        if (o && o.paymentStatus !== 'COMPLETED') {
          await markOrderPaid(o.id, o.orderNumber, o.customerPhone);
        }
        const order = await prisma.order.findFirst({
          where: { OR: [{ orderNumber: mref || ref }, { pesapalTrackingId: trackingId }] },
        });
        return res.json({
          success: true,
          type: 'order',
          data: {
            ref: order?.orderNumber,
            paymentStatus: order?.paymentStatus,
            status: order?.status,
          },
        });
      }
    }

    // Fallback: status by ref only
    if (ref.toUpperCase().startsWith('EC-')) {
      const en = await prisma.courseEnrollment.findUnique({ where: { enrollmentNumber: ref.toUpperCase() } });
      return res.json({
        success: true,
        type: 'course',
        data: { ref: en?.enrollmentNumber, paymentStatus: en?.paymentStatus, status: en?.status },
      });
    }
    if (ref.toUpperCase().startsWith('EB-')) {
      const b = await prisma.booking.findUnique({ where: { bookingNumber: ref.toUpperCase() } });
      return res.json({
        success: true,
        type: 'booking',
        data: { ref: b?.bookingNumber, paymentStatus: b?.paymentStatus, status: b?.status },
      });
    }
    if (ref) {
      const o = await prisma.order.findUnique({ where: { orderNumber: ref } });
      return res.json({
        success: true,
        type: 'order',
        data: { ref: o?.orderNumber, paymentStatus: o?.paymentStatus, status: o?.status },
      });
    }

    throw new AppError('Could not confirm payment', 400);
  } catch (err) {
    next(err);
  }
});



// POST /api/payments/initiate-course — Pesapal for college enrollment (EC-...)
router.post('/initiate-course', async (req, res, next) => {
  try {
    const { enrollmentNumber } = z.object({ enrollmentNumber: z.string() }).parse(req.body);
    const row = await prisma.courseEnrollment.findUnique({
      where: { enrollmentNumber },
      include: { course: true },
    });
    if (!row) throw new AppError('Enrollment not found', 404);
    if (row.paymentStatus === 'COMPLETED') throw new AppError('Already paid', 400);

    const appUrl = (process.env.APP_URL || (process.env.NODE_ENV === 'production' ? 'https://emish-web.onrender.com' : 'http://localhost:3000')).replace(/\/$/, '');

    if (!pesapal.isPesapalConfigured()) {
      return res.json({
        success: true,
        demo: true,
        message: 'Pesapal sandbox (keys not set)',
        data: {
          order_tracking_id: 'DEMO-' + row.enrollmentNumber,
          redirect_url: `${appUrl}/pay.html?booking=${encodeURIComponent(row.enrollmentNumber)}&amount=${row.price}&type=course`,
          merchant_reference: row.enrollmentNumber,
          amount: row.price,
        },
      });
    }

    const notificationId = process.env.PESAPAL_IPN_ID || '';
    if (!notificationId) throw new AppError('PESAPAL_IPN_ID missing', 400);

    const nameParts = row.customerName.trim().split(/\s+/);
    const result = await pesapal.submitOrder({
      id: row.enrollmentNumber,
      currency: 'TZS',
      amount: row.price,
      description: `Emish College ${row.enrollmentNumber} - ${row.course?.nameEn || 'Course'}`.slice(0, 100),
      callback_url: (() => {
        const base = process.env.PESAPAL_CALLBACK_URL || `${appUrl}/payment-callback.html`;
        const sep = base.includes('?') ? '&' : '?';
        return `${base}${sep}course=${encodeURIComponent(row.enrollmentNumber)}`;
      })(),
      notification_id: notificationId,
      billing_address: {
        phone_number: row.customerPhone.startsWith('+')
          ? row.customerPhone
          : row.customerPhone.startsWith('255')
            ? `+${row.customerPhone}`
            : `+255${row.customerPhone.replace(/^0/, '')}`,
        email_address: row.customerEmail || undefined,
        country_code: 'TZ',
        first_name: nameParts[0] || 'Student',
        last_name: nameParts.slice(1).join(' ') || nameParts[0] || 'Student',
        line_1: row.campus || 'Emish Beauty College',
        city: 'Dar es Salaam',
      },
    });

    await prisma.courseEnrollment.update({
      where: { id: row.id },
      data: {
        pesapalTrackingId: result.order_tracking_id,
        pesapalMerchantRef: result.merchant_reference || row.enrollmentNumber,
      },
    });

    res.json({
      success: true,
      data: {
        order_tracking_id: result.order_tracking_id,
        redirect_url: result.redirect_url,
        merchant_reference: result.merchant_reference,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/course-status/:enrollmentNumber', async (req, res, next) => {
  try {
    const row = await prisma.courseEnrollment.findUnique({
      where: { enrollmentNumber: req.params.enrollmentNumber },
      include: { course: true },
    });
    if (!row) throw new AppError('Enrollment not found', 404);
    res.json({
      success: true,
      data: {
        enrollmentNumber: row.enrollmentNumber,
        paymentStatus: row.paymentStatus,
        status: row.status,
        price: row.price,
        campus: row.campus,
        courseName: row.course?.nameEn,
      },
    });
  } catch (err) {
    next(err);
  }
});


export default router;
