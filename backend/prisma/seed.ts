import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'

const prisma = new PrismaClient()

async function main() {
  console.log('🌱 Seeding database...')

  // Demo user
  const hashedPassword = await bcrypt.hash('password123', 12)
  const user = await prisma.user.upsert({
    where: { email: 'demo@jobpilot.io' },
    update: {},
    create: {
      email: 'demo@jobpilot.io',
      password: hashedPassword,
      name: 'Alex Demo',
      plan: 'pro',
      emailVerified: new Date(),
    },
  })

  // Profile
  await prisma.candidateProfile.upsert({
    where: { userId: user.id },
    update: {},
    create: {
      userId: user.id,
      fullName: 'Alex Demo',
      phone: '+49 123 456789',
      location: 'Berlin, Germany',
      targetRoles: ['DevOps Engineer', 'Platform Engineer', 'SRE'],
      targetLocations: ['Berlin', 'Germany', 'Remote'],
      workType: 'remote',
      experienceLevel: 'senior',
      salaryMin: 80000,
      salaryMax: 120000,
      salaryCurrency: 'EUR',
      linkedinUrl: 'https://linkedin.com/in/alexdemo',
      summary: 'Senior DevOps/Platform Engineer with 8 years of experience building scalable infrastructure on AWS and GCP.',
      skills: ['Kubernetes', 'Terraform', 'AWS', 'Docker', 'CI/CD', 'Python', 'Go', 'Prometheus', 'Grafana'],
      languages: ['English', 'German'],
    },
  })

  // Auto-apply settings
  await prisma.autoApplySettings.upsert({
    where: { userId: user.id },
    update: {},
    create: {
      userId: user.id,
      isEnabled: false,
      minRelevanceScore: 70,
      dailyLimit: 10,
      platforms: ['linkedin', 'indeed', 'stepstone'],
      excludeCompanies: [],
      includeKeywords: ['Kubernetes', 'DevOps'],
      excludeKeywords: ['Junior', 'Internship'],
    },
  })

  // Sample job listings
  const jobs = [
    { title: 'Senior DevOps Engineer', company: 'SAP SE', location: 'Walldorf, Germany', platform: 'linkedin', workType: 'hybrid' },
    { title: 'Platform Engineer', company: 'BMW Group', location: 'Munich, Germany', platform: 'stepstone', workType: 'hybrid' },
    { title: 'Site Reliability Engineer', company: 'Zalando', location: 'Berlin, Germany', platform: 'indeed', workType: 'remote' },
    { title: 'Cloud Infrastructure Engineer', company: 'Siemens', location: 'Berlin, Germany', platform: 'xing', workType: 'onsite' },
    { title: 'DevOps Lead', company: 'Delivery Hero', location: 'Berlin, Germany', platform: 'linkedin', workType: 'remote' },
  ]

  for (const job of jobs) {
    await prisma.jobListing.upsert({
      where: { sourceUrl: `https://example.com/jobs/${job.company.toLowerCase().replace(/\s/g, '-')}` },
      update: {},
      create: {
        ...job,
        sourceUrl: `https://example.com/jobs/${job.company.toLowerCase().replace(/\s/g, '-')}`,
        description: `We are looking for an experienced ${job.title} to join our team. You will work with cutting-edge technologies including Kubernetes, Terraform, AWS/GCP, and contribute to our platform engineering initiatives.\n\nRequirements:\n- 5+ years of experience in DevOps/Platform Engineering\n- Strong Kubernetes knowledge\n- Experience with Terraform or Pulumi\n- CI/CD pipeline design and implementation\n- Cloud platforms (AWS, GCP, or Azure)`,
        jobType: 'full_time',
        postedAt: new Date(Date.now() - Math.random() * 7 * 24 * 60 * 60 * 1000),
      },
    })
  }

  console.log('✅ Seed complete')
}

main().catch(e => { console.error(e); process.exit(1) }).finally(() => prisma.$disconnect())
