import { Router, Response, NextFunction } from 'express'
import { prisma } from '../utils/prisma'
import { authenticate, AuthRequest } from '../middleware/auth'
import { uploadResume } from '../middleware/upload'
import { AppError } from '../middleware/errorHandler'
import axios from 'axios'
import fs from 'fs'

export const resumeRoutes = Router()
resumeRoutes.use(authenticate)

const AI_URL = process.env.AI_SERVICE_URL || 'http://localhost:8000'

resumeRoutes.post('/upload', (req: AuthRequest, res: Response, next: NextFunction) => {
  uploadResume(req as never, res, async (err) => {
    if (err) return next(err)
    if (!req.file) return next(new AppError('No file uploaded', 400))

    try {
      const count = await prisma.resume.count({ where: { userId: req.userId } })
      if (count >= 5) {
        fs.unlinkSync(req.file.path)
        throw new AppError('Maximum 5 resumes allowed', 400)
      }

      // Call AI service to parse
      let parsedData = null
      try {
        const form = new FormData()
        const fileBuffer = fs.readFileSync(req.file.path)
        const blob = new Blob([fileBuffer], { type: req.file.mimetype })
        form.append('file', blob, req.file.originalname)
        const { data } = await axios.post(`${AI_URL}/parse-resume`, form, {
          headers: { 'Content-Type': 'multipart/form-data' },
          timeout: 60_000,
        })
        parsedData = data
      } catch {
        // Parse failed — continue without parsed data
      }

      const resume = await prisma.resume.create({
        data: {
          userId: req.userId!,
          fileName: req.file.originalname,
          filePath: req.file.path,
          fileSize: req.file.size,
          isDefault: count === 0, // first resume becomes default
          parsedData,
        },
      })

      res.status(201).json(resume)
    } catch (e) { next(e) }
  })
})

resumeRoutes.get('/', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const resumes = await prisma.resume.findMany({
      where: { userId: req.userId },
      orderBy: { createdAt: 'desc' },
    })
    res.json(resumes)
  } catch (e) { next(e) }
})

resumeRoutes.delete('/:id', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const resume = await prisma.resume.findFirst({ where: { id: String(req.params.id), userId: req.userId! } })
    if (!resume) throw new AppError('Resume not found', 404)
    fs.existsSync(resume.filePath) && fs.unlinkSync(resume.filePath)
    await prisma.resume.delete({ where: { id: resume.id } })
    res.json({ message: 'Resume deleted' })
  } catch (e) { next(e) }
})

resumeRoutes.put('/:id/default', async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const resume = await prisma.resume.findFirst({ where: { id: String(req.params.id), userId: req.userId! } })
    if (!resume) throw new AppError('Resume not found', 404)

    await prisma.$transaction([
      prisma.resume.updateMany({ where: { userId: req.userId! }, data: { isDefault: false } }),
      prisma.resume.update({ where: { id: resume.id }, data: { isDefault: true } }),
    ])

    res.json({ message: 'Default resume updated' })
  } catch (e) { next(e) }
})
