import { Router } from 'express';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { AppError } from '../middleware/errorHandler.js';
import { authenticate, requireAdmin, AuthRequest } from '../middleware/auth.js';

const router = Router();
const prisma = new PrismaClient();

export const CHINA_PAY = {
  mixx: { network: 'Mixx by Yas', number: '0718700736', name: 'Emish Kidogokidogo' },
  nmb: { bank: 'NMB', accountName: 'NMB EMISH INTERPRISE', accountNumber: '22610039401' },
  phone: '0672283434',
  location: 'Sinza Mori DSM',
};

router.get('/pay-info', (_req, res) => {
  res.json({ success: true, data: CHINA_PAY });
});

router.get('/', async (_req, res, next) => {
  try {
    const packages = await prisma.chinaPackage.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { dailyAmount: 'desc' }],
    });
    res.json({ success: true, data: packages, pay: CHINA_PAY });
  } catch (err) {
    next(err);
  }
});

router.get('/membership/:number', async (req, res, next) => {
  try {
    const row = await prisma.chinaMembership.findUnique({
      where: { membershipNumber: req.params.number },
      include: { package: true },
    });
    if (!row) throw new AppError('Membership not found', 404);
    res.json({
      success: true,
      data: {
        membershipNumber: row.membershipNumber,
        paymentStatus: row.paymentStatus,
        status: row.status,
        dailyAmount: row.dailyAmount,
        travelBenefit: row.travelBenefit,
        packageName: row.package?.nameEn,
        pay: CHINA_PAY,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/all', authenticate, requireAdmin, async (_req, res, next) => {
  try {
    const [packages, members] = await Promise.all([
      prisma.chinaPackage.findMany({ orderBy: { sortOrder: 'asc' } }),
      prisma.chinaMembership.findMany({
        orderBy: { createdAt: 'desc' },
        take: 100,
        include: { package: { select: { nameEn: true, slug: true } } },
      }),
    ]);
    res.json({ success: true, data: { packages, members } });
  } catch (err) {
    next(err);
  }
});

router.get('/:slugOrId', async (req, res, next) => {
  try {
    const key = req.params.slugOrId;
    const row = await prisma.chinaPackage.findFirst({
      where: { isActive: true, OR: [{ slug: key }, { id: key }] },
    });
    if (!row) throw new AppError('Package not found', 404);
    res.json({ success: true, data: row, pay: CHINA_PAY });
  } catch (err) {
    next(err);
  }
});

router.post('/join', async (req, res, next) => {
  try {
    const body = z
      .object({
        packageSlug: z.string().optional(),
        packageId: z.string().optional(),
        customerName: z.string().min(2),
        customerPhone: z.string().min(9),
        customerEmail: z.string().optional(),
        notes: z.string().optional(),
        paymentMethod: z.enum(['MIXX', 'NMB', 'OTHER']).optional(),
      })
      .parse(req.body);

    if (!body.packageSlug && !body.packageId) throw new AppError('packageSlug required', 400);

    const pkg = await prisma.chinaPackage.findFirst({
      where: {
        isActive: true,
        ...(body.packageId ? { id: body.packageId } : { slug: body.packageSlug }),
      },
    });
    if (!pkg) throw new AppError('Package not found', 404);

    let phone = body.customerPhone.replace(/\s+/g, '');
    if (phone.startsWith('0')) phone = '255' + phone.slice(1);
    if (phone.startsWith('+')) phone = phone.slice(1);

    const membershipNumber =
      'CK-' +
      new Date().toISOString().slice(0, 10).replace(/-/g, '') +
      '-' +
      Math.random().toString(36).slice(2, 6).toUpperCase();

    const membership = await prisma.chinaMembership.create({
      data: {
        membershipNumber,
        packageId: pkg.id,
        customerName: body.customerName,
        customerPhone: phone,
        customerEmail: body.customerEmail || null,
        notes: body.notes || null,
        dailyAmount: pkg.dailyAmount,
        travelBenefit: pkg.travelBenefit,
        status: 'PENDING',
        paymentStatus: 'PENDING',
        paymentMethod: body.paymentMethod || null,
      },
    });

    res.status(201).json({
      success: true,
      data: {
        membershipNumber: membership.membershipNumber,
        packageName: pkg.nameEn,
        packageNameSw: pkg.nameSw,
        dailyAmount: pkg.dailyAmount,
        travelBenefit: pkg.travelBenefit,
        paymentStatus: membership.paymentStatus,
        pay: CHINA_PAY,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.patch('/membership/:number/paid', authenticate, requireAdmin, async (req: AuthRequest, res, next) => {
  try {
    const row = await prisma.chinaMembership.update({
      where: { membershipNumber: req.params.number },
      data: { paymentStatus: 'COMPLETED', status: 'ACTIVE' },
    });
    res.json({ success: true, data: row });
  } catch (err) {
    next(err);
  }
});

export default router;
