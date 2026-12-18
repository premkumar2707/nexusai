/**
 * EXAMNEXUS AI — Prisma / MySQL Demo Seed Script
 * Run with: npx prisma db seed (requires DATABASE_URL in .env)
 * Never hardcodes production passwords; uses demo-only placeholder hashes when DEMO_MODE=true.
 */
import crypto from 'crypto';

async function main() {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error('Refusing to seed demo accounts in production without ALLOW_DEMO_SEED=true.');
  }

  let PrismaClient;
  try {
    ({ PrismaClient } = await import('@prisma/client'));
  } catch {
    console.error('Install @prisma/client and run `npx prisma generate` before running prisma/seed.mjs.');
    process.exit(1);
  }

  const prisma = new PrismaClient();
  const hashDemoPassword = (raw) =>
    crypto.createHash('sha256').update(`examnexus_demo_salt_${raw}`).digest('hex');

  try {
    const admin = await prisma.user.upsert({
      where: { email: 'admin@examnexus.local' },
      update: {},
      create: {
        email: 'admin@examnexus.local',
        passwordHash: hashDemoPassword('DemoAdmin#2026'),
        displayName: 'Dr. Elena Vance (Demo Admin)',
        role: 'admin',
        department: 'Academic Affairs',
        isDemo: true,
      },
    });

    const faculty = await prisma.user.upsert({
      where: { email: 'faculty@examnexus.local' },
      update: {},
      create: {
        email: 'faculty@examnexus.local',
        passwordHash: hashDemoPassword('DemoFaculty#2026'),
        displayName: 'Prof. Marcus Chen (Demo Faculty)',
        role: 'faculty',
        department: 'Computer Science',
        isDemo: true,
      },
    });

    const student = await prisma.user.upsert({
      where: { email: 'student@examnexus.local' },
      update: {},
      create: {
        email: 'student@examnexus.local',
        passwordHash: hashDemoPassword('DemoStudent#2026'),
        displayName: 'Aarav Patel (Demo Student)',
        role: 'student',
        department: 'Computer Science',
        isDemo: true,
      },
    });

    const subject = await prisma.subject.upsert({
      where: { code: 'CS-401' },
      update: {},
      create: {
        code: 'CS-401',
        name: 'Distributed Systems',
        department: 'Computer Science',
      },
    });

    const exam = await prisma.exam.create({
      data: {
        title: 'Distributed Systems & Consensus Protocols [Demo]',
        subjectId: subject.id,
        subjectName: subject.name,
        description: 'Seeded evaluation covering Raft consensus, CAP theorem, and idempotent RPCs.',
        durationMinutes: 25,
        passingScore: 70,
        difficulty: 'advanced',
        status: 'published',
        proctoringEnabled: true,
        negativeMarking: 0.25,
        resultsPublished: true,
        isDemo: true,
        createdById: faculty.id,
        questions: {
          create: [
            {
              prompt:
                'In Raft, what guarantees an elected leader holds all committed entries from earlier terms?',
              type: 'mcq',
              optionsJson: [
                'Election Restriction on up-to-date logs',
                'Global NTP clock sync',
                'Two-phase commit proxy locks',
                'Client-side retry buffers',
              ],
              correctIndex: 0,
              correctAnswerText: 'Election Restriction on up-to-date logs',
              explanation:
                'Voters deny RequestVote RPCs if a candidate log is less up-to-date than the voter log.',
              topic: 'Consensus Algorithms',
              section: 'Section A',
              difficulty: 'hard',
              bloomLevel: 'analyze',
              points: 15,
              orderIndex: 0,
            },
          ],
        },
      },
    });

    await prisma.auditLog.create({
      data: {
        actorId: admin.id,
        actorRole: 'admin',
        action: 'DEMO_SEED_COMPLETED',
        targetType: 'exam',
        targetId: exam.id,
        summary: `Seeded demo users (${student.email}, ${faculty.email}, ${admin.email}) and exam "${exam.title}".`,
      },
    });

    console.log('ExamNexus AI Prisma seed completed successfully.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
