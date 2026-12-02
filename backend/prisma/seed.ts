import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  AccountStatus,
  CampusRole,
  EventType,
  NewsCategory,
  PostStatus,
  PrismaClient,
  Semester,
} from '@prisma/client';
import { Pool } from 'pg';
import { hashPassword } from '../src/common/utils/password.util';

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL manquant dans .env');
  }

  const pool = new Pool({ connectionString });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });

  try {
    const years = [
      { label: '2024-2025', isCurrent: false },
      { label: '2025-2026', isCurrent: false },
      { label: '2026-2027', isCurrent: true },
    ];

    for (const year of years) {
      await prisma.academicYear.upsert({
        where: { label: year.label },
        update: { isCurrent: year.isCurrent },
        create: year,
      });
    }

    const levelsData = [
      { code: 'L1', name: 'Licence 1', cycle: 'BACHELOR', sortOrder: 1 },
      { code: 'L2', name: 'Licence 2', cycle: 'BACHELOR', sortOrder: 2 },
      { code: 'L3', name: 'Licence 3', cycle: 'BACHELOR', sortOrder: 3 },
      { code: 'M1', name: 'Master 1', cycle: 'MASTER', sortOrder: 4 },
      { code: 'M2', name: 'Master 2', cycle: 'MASTER', sortOrder: 5 },
    ];

    const levelsByCode = new Map<string, string>();
    for (const lvl of levelsData) {
      const record = await prisma.academicLevel.upsert({
        where: { code: lvl.code },
        update: { name: lvl.name, cycle: lvl.cycle, sortOrder: lvl.sortOrder },
        create: lvl,
      });
      levelsByCode.set(lvl.code, record.id);
    }

    const programsData = [
      {
        code: 'GL',
        name: 'Génie Logiciel',
        description:
          'Conception, développement, qualité et architecture logicielle.',
      },
      {
        code: 'SR',
        name: 'Systèmes et Réseaux',
        description:
          'Administration système, infrastructure réseau et télécommunications.',
      },
      {
        code: 'SI',
        name: "Systèmes d'Information",
        description:
          "Urbanisation, bases de données et pilotage des systèmes d'information.",
      },
      {
        code: 'IA',
        name: 'Intelligence Artificielle et Data',
        description:
          'Science des données, apprentissage automatique et analytique.',
      },
      {
        code: 'CS',
        name: 'Cybersécurité',
        description:
          'Sécurité des réseaux, audit, cryptographie et réponse aux incidents.',
      },
    ];

    const programsByCode = new Map<string, string>();
    for (const prog of programsData) {
      const record = await prisma.academicProgram.upsert({
        where: { code: prog.code },
        update: { name: prog.name, description: prog.description },
        create: prog,
      });
      programsByCode.set(prog.code, record.id);
    }

    const subjectsData = [
      {
        code: 'ALGO101',
        name: 'Algorithmique et Structures de Données',
        semester: Semester.S1,
        programCode: 'GL',
        levelCode: 'L1',
      },
      {
        code: 'BDD102',
        name: 'Bases de Données Relationnelles',
        semester: Semester.S2,
        programCode: 'GL',
        levelCode: 'L1',
      },
      {
        code: 'WEB201',
        name: 'Développement Web et APIs',
        semester: Semester.S1,
        programCode: 'GL',
        levelCode: 'L2',
      },
      {
        code: 'ARCHI202',
        name: 'Architecture Logicielle et Modélisation UML',
        semester: Semester.S2,
        programCode: 'GL',
        levelCode: 'L2',
      },
      {
        code: 'GL301',
        name: 'Qualité Logicielle, Tests et DevOps',
        semester: Semester.S1,
        programCode: 'GL',
        levelCode: 'L3',
      },
      {
        code: 'RES101',
        name: 'Fondamentaux des Réseaux Informatiques',
        semester: Semester.S1,
        programCode: 'SR',
        levelCode: 'L1',
      },
      {
        code: 'SYS201',
        name: 'Administration Linux et Virtualisation',
        semester: Semester.S1,
        programCode: 'SR',
        levelCode: 'L2',
      },
      {
        code: 'SEC301',
        name: 'Sécurité des Infrastructures Réseaux',
        semester: Semester.S1,
        programCode: 'CS',
        levelCode: 'L3',
      },
    ];

    for (const subj of subjectsData) {
      const programId = programsByCode.get(subj.programCode);
      const levelId = levelsByCode.get(subj.levelCode);
      if (!programId || !levelId) continue;

      await prisma.subject.upsert({
        where: {
          code_programId_levelId: {
            code: subj.code,
            programId,
            levelId,
          },
        },
        update: { name: subj.name, semester: subj.semester },
        create: {
          code: subj.code,
          name: subj.name,
          semester: subj.semester,
          programId,
          levelId,
        },
      });
    }

    const demoPassword = await hashPassword('CampusDev2026!');
    const glId = programsByCode.get('GL');
    const l2Id = levelsByCode.get('L2');

    const demoUsers = [
      {
        email: 'admin@iaicameroun.cm',
        roles: [CampusRole.SUPER_ADMIN, CampusRole.ADMINISTRATION],
        firstName: 'Direction',
        lastName: 'IAI Cameroun',
        program: null,
        level: null,
      },
      {
        email: 'moderateur@iaicameroun.cm',
        roles: [CampusRole.MODERATOR],
        firstName: 'Équipe',
        lastName: 'Modération',
        program: null,
        level: null,
      },
      {
        email: 'enseignant@iaicameroun.cm',
        roles: [CampusRole.TEACHER],
        firstName: 'Jean',
        lastName: 'Mballa',
        program: 'Génie Logiciel',
        level: null,
      },
      {
        email: 'etudiant@iaicameroun.cm',
        roles: [CampusRole.STUDENT],
        firstName: 'Aïcha',
        lastName: 'Ndi',
        program: 'Génie Logiciel',
        level: 'Licence 2',
        programId: glId,
        levelId: l2Id,
      },
    ];

    let adminId: string | null = null;

    for (const u of demoUsers) {
      const existing = await prisma.user.findUnique({
        where: { email: u.email },
      });

      const user = existing
        ? existing
        : await prisma.user.create({
            data: {
              email: u.email,
              passwordHash: demoPassword,
              status: AccountStatus.ACTIVE,
              emailVerifiedAt: new Date(),
              profile: {
                create: {
                  firstName: u.firstName,
                  lastName: u.lastName,
                  program: u.program,
                  level: u.level,
                  programId: u.programId ?? null,
                  levelId: u.levelId ?? null,
                  privacyConsentAt: new Date(),
                },
              },
              notificationPreference: {
                create: {},
              },
              roles: {
                create: u.roles.map((role) => ({ role })),
              },
            },
          });

      if (u.email === 'admin@iaicameroun.cm') {
        adminId = user.id;
      }
    }

    if (adminId) {
      const existingWelcome = await prisma.post.findFirst({
        where: {
          title: 'Bienvenue sur Connecté le Campus — IAI Cameroun',
          authorId: adminId,
        },
      });

      if (!existingWelcome) {
        const post = await prisma.post.create({
          data: {
            title: 'Bienvenue sur Connecté le Campus — IAI Cameroun',
            content:
              'La plateforme numérique unifiée du campus est ouverte en phase MVP : retrouvez vos épreuves, corrigés, supports de cours et les annonces officielles de l’établissement.',
            category: NewsCategory.ADMINISTRATION,
            isOfficial: true,
            isPinned: true,
            isImportant: true,
            status: PostStatus.PUBLISHED,
            publishedAt: new Date(),
            authorId: adminId,
          },
        });

        await prisma.campusEvent.create({
          data: {
            title: 'Atelier de lancement — Connecté le Campus',
            description:
              'Présentation de la plateforme auprès des délégués de filières et des enseignants référents.',
            eventType: EventType.WORKSHOP,
            location: 'Amphithéâtre principal — IAI Cameroun',
            startsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
            endsAt: new Date(
              Date.now() + 7 * 24 * 60 * 60 * 1000 + 2 * 60 * 60 * 1000,
            ),
            isOfficial: true,
            postId: post.id,
            organizerId: adminId,
          },
        });
      }
    }

    console.log('Seed exécuté avec succès.');
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Erreur lors du seed:', err);
  process.exit(1);
});
