import { Router } from 'express';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { AppError } from '../middleware/errorHandler.js';
import { authenticate, requireAdmin, AuthRequest } from '../middleware/auth.js';

const router = Router();
const prisma = new PrismaClient();

router.get('/', async (_req, res, next) => {
  try {
    const courses = await prisma.course.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { price: 'asc' }],
    });
    res.json({ success: true, data: courses });
  } catch (err) {
    next(err);
  }
});

router.get('/:slugOrId', async (req, res, next) => {
  try {
    const key = req.params.slugOrId;
    const course = await prisma.course.findFirst({
      where: {
        OR: [{ slug: key }, { id: key }],
        isActive: true,
      },
    });
    if (!course) throw new AppError('Course not found', 404);
    res.json({ success: true, data: course });
  } catch (err) {
    next(err);
  }
});

// Public enroll (payment pending)
router.post('/enroll', async (req, res, next) => {
  try {
    const body = z
      .object({
        courseSlug: z.string().optional(),
        courseId: z.string().optional(),
        customerName: z.string().min(2),
        customerPhone: z.string().min(9),
        customerEmail: z.string().email().optional().or(z.literal('')),
        campus: z.enum(['Dar es Salaam', 'Arusha', 'Dodoma', 'Dar']),
        preferredStart: z.string().optional(),
        notes: z.string().optional(),
      })
      .parse(req.body);

    const course = await prisma.course.findFirst({
      where: {
        isActive: true,
        OR: [
          body.courseId ? { id: body.courseId } : undefined,
          body.courseSlug ? { slug: body.courseSlug } : undefined,
        ].filter(Boolean) as any,
      },
    });
    if (!course) throw new AppError('Course not found', 404);

    let phone = body.customerPhone.replace(/\s+/g, '');
    if (phone.startsWith('0')) phone = '255' + phone.slice(1);
    if (phone.startsWith('+')) phone = phone.slice(1);

    const enrollmentNumber =
      'EC-' +
      new Date().toISOString().slice(0, 10).replace(/-/g, '') +
      '-' +
      Math.random().toString(36).slice(2, 6).toUpperCase();

    const campus =
      body.campus === 'Dar' ? 'Dar es Salaam (Sinza Mori)' : body.campus === 'Dar es Salaam' ? 'Dar es Salaam (Sinza Mori)' : body.campus;

    const enrollment = await prisma.courseEnrollment.create({
      data: {
        enrollmentNumber,
        courseId: course.id,
        customerName: body.customerName,
        customerPhone: phone,
        customerEmail: body.customerEmail || null,
        campus,
        preferredStart: body.preferredStart || null,
        notes: body.notes || null,
        price: course.price,
        status: 'PENDING',
        paymentStatus: 'PENDING',
      },
      include: { course: true },
    });

    res.status(201).json({
      success: true,
      data: {
        enrollmentNumber: enrollment.enrollmentNumber,
        price: enrollment.price,
        courseName: course.nameEn,
        campus: enrollment.campus,
        paymentStatus: enrollment.paymentStatus,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/enrollment/:number', async (req, res, next) => {
  try {
    const row = await prisma.courseEnrollment.findUnique({
      where: { enrollmentNumber: req.params.number },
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
        course: row.course?.nameEn,
      },
    });
  } catch (err) {
    next(err);
  }
});

// Admin list
router.get('/admin/all', authenticate, requireAdmin, async (_req, res, next) => {
  try {
    const courses = await prisma.course.findMany({ orderBy: { sortOrder: 'asc' } });
    res.json({ success: true, data: courses });
  } catch (err) {
    next(err);
  }
});

router.post('/', authenticate, requireAdmin, async (req: AuthRequest, res, next) => {
  try {
    const data = z
      .object({
        nameEn: z.string(),
        nameSw: z.string(),
        slug: z.string(),
        descriptionEn: z.string(),
        descriptionSw: z.string(),
        durationMonths: z.number().int().positive(),
        price: z.number().int().positive(),
        includesEn: z.string(),
        includesSw: z.string(),
        bonusesEn: z.string().optional(),
        bonusesSw: z.string().optional(),
        campuses: z.string().optional(),
        imageUrl: z.string().optional(),
        isFeatured: z.boolean().optional(),
        isActive: z.boolean().optional(),
      })
      .parse(req.body);
    const course = await prisma.course.create({
      data: {
        ...data,
        campuses: data.campuses || 'Dar es Salaam (Sinza Mori), Arusha, Dodoma',
        isActive: data.isActive !== false,
      },
    });
    res.status(201).json({ success: true, data: course });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id', authenticate, requireAdmin, async (req: AuthRequest, res, next) => {
  try {
    const data = z
      .object({
        nameEn: z.string().optional(),
        nameSw: z.string().optional(),
        descriptionEn: z.string().optional(),
        descriptionSw: z.string().optional(),
        durationMonths: z.number().int().optional(),
        price: z.number().int().positive().optional(),
        includesEn: z.string().optional(),
        includesSw: z.string().optional(),
        bonusesEn: z.string().optional().nullable(),
        bonusesSw: z.string().optional().nullable(),
        campuses: z.string().optional(),
        imageUrl: z.string().optional().nullable(),
        isFeatured: z.boolean().optional(),
        isActive: z.boolean().optional(),
      })
      .parse(req.body);
    const course = await prisma.course.update({ where: { id: req.params.id }, data });
    res.json({ success: true, data: course });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', authenticate, requireAdmin, async (req: AuthRequest, res, next) => {
  try {
    await prisma.course.update({ where: { id: req.params.id }, data: { isActive: false } });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

export default router;
