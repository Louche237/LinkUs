import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { StorageService } from '../src/storage/storage.service';

describe('Connecté le Campus API (MVP E2E)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let storage: StorageService;

  const uniqueTag = Date.now();
  const studentEmail = `e2e.student.${uniqueTag}@iaicameroun.cm`;
  const studentPassword = 'Password123!';
  const newPassword = 'NewPassword456!';

  let verificationToken = '';
  let resetToken = '';
  let studentAccessToken = '';
  let studentRefreshToken = '';
  let studentId = '';
  let teacherToken = '';
  let adminToken = '';
  let moderatorToken = '';

  let subjectId = '';
  let academicYearId = '';
  let uploadedDocId = '';
  let uploadedStorageKey = '';
  let createdPostId = '';
  let createdEventId = '';
  let createdReportId = '';

  before(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();

    prisma = app.get(PrismaService);
    storage = app.get(StorageService);
  });

  after(async () => {
    if (createdReportId) {
      await prisma.report.deleteMany({ where: { id: createdReportId } });
    }
    if (createdEventId) {
      await prisma.campusEvent.deleteMany({ where: { id: createdEventId } });
    }
    if (createdPostId) {
      await prisma.post.deleteMany({ where: { id: createdPostId } });
    }
    if (uploadedDocId) {
      await prisma.academicDocument.deleteMany({ where: { id: uploadedDocId } });
    }
    if (uploadedStorageKey) {
      await storage.deleteFile(uploadedStorageKey);
    }
    if (studentId) {
      await prisma.auditLog.deleteMany({ where: { actorId: studentId } });
      await prisma.user.deleteMany({ where: { id: studentId } });
    }
    await app.close();
  });

  it('GET /api/health returns database up', async () => {
    const res = await request(app.getHttpServer()).get('/api/health').expect(200);
    assert.equal(res.body.status, 'ok');
    assert.equal(res.body.database, 'up');
  });

  it('rejects registration without privacy consent', async () => {
    await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        email: studentEmail,
        password: studentPassword,
        firstName: 'Test',
        lastName: 'Student',
        privacyConsent: false,
      })
      .expect(400);
  });

  it('registers, verifies email, logs in, refreshes and resets password', async () => {
    const reg = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({
        email: studentEmail,
        password: studentPassword,
        firstName: 'Kouam',
        lastName: 'Junior',
        program: 'Génie Logiciel',
        level: 'Licence 2',
        privacyConsent: true,
      })
      .expect(201);

    assert.ok(reg.body.devVerificationToken);
    verificationToken = reg.body.devVerificationToken;
    studentId = reg.body.user.id;

    await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: studentEmail, password: studentPassword })
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/auth/verify-email')
      .send({ token: verificationToken })
      .expect(200);

    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: studentEmail, password: studentPassword })
      .expect(200);

    assert.ok(login.body.accessToken);
    assert.ok(login.body.refreshToken);
    studentAccessToken = login.body.accessToken;
    studentRefreshToken = login.body.refreshToken;

    const refreshed = await request(app.getHttpServer())
      .post('/api/auth/refresh')
      .send({ refreshToken: studentRefreshToken })
      .expect(200);

    assert.ok(refreshed.body.accessToken);
    assert.notEqual(refreshed.body.refreshToken, studentRefreshToken);

    await request(app.getHttpServer())
      .post('/api/auth/refresh')
      .send({ refreshToken: studentRefreshToken })
      .expect(401);

    studentAccessToken = refreshed.body.accessToken;
    studentRefreshToken = refreshed.body.refreshToken;

    const forgot = await request(app.getHttpServer())
      .post('/api/auth/forgot-password')
      .send({ email: studentEmail })
      .expect(200);

    resetToken = forgot.body.devResetToken;
    assert.ok(resetToken);

    await request(app.getHttpServer())
      .post('/api/auth/reset-password')
      .send({ token: resetToken, newPassword })
      .expect(200);

    const relogin = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: studentEmail, password: newPassword })
      .expect(200);

    studentAccessToken = relogin.body.accessToken;
    studentRefreshToken = relogin.body.refreshToken;
  });

  it('reads and updates user profile and personalized dashboard', async () => {
    const me = await request(app.getHttpServer())
      .get('/api/users/me')
      .set('Authorization', `Bearer ${studentAccessToken}`)
      .expect(200);

    assert.equal(me.body.email, studentEmail);

    const updated = await request(app.getHttpServer())
      .patch('/api/users/me')
      .set('Authorization', `Bearer ${studentAccessToken}`)
      .send({ bio: 'Étudiant passionné de systèmes distribués' })
      .expect(200);

    assert.equal(
      updated.body.bio,
      'Étudiant passionné de systèmes distribués',
    );

    const dashboard = await request(app.getHttpServer())
      .get('/api/users/me/dashboard')
      .set('Authorization', `Bearer ${studentAccessToken}`)
      .expect(200);

    assert.ok(Array.isArray(dashboard.body.recentNews));
    assert.ok(Array.isArray(dashboard.body.upcomingEvents));

    await request(app.getHttpServer())
      .get('/api/admin/stats')
      .set('Authorization', `Bearer ${studentAccessToken}`)
      .expect(403);
  });

  it('handles academic library upload, teacher validation, download, and favorites', async () => {
    const [subjectsRes, yearsRes] = await Promise.all([
      request(app.getHttpServer()).get('/api/academic/subjects').expect(200),
      request(app.getHttpServer()).get('/api/academic/years').expect(200),
    ]);

    assert.ok(subjectsRes.body.length > 0);
    assert.ok(yearsRes.body.length > 0);
    subjectId = subjectsRes.body[0].id;
    academicYearId = yearsRes.body[0].id;

    const fakePdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

    const upload = await request(app.getHttpServer())
      .post('/api/academic/documents')
      .set('Authorization', `Bearer ${studentAccessToken}`)
      .field('title', `Sujet CC Algorithmique ${uniqueTag}`)
      .field('documentType', 'CONTINUOUS_ASSESSMENT')
      .field('examSession', 'CC')
      .field('semester', 'S1')
      .field('subjectId', subjectId)
      .field('academicYearId', academicYearId)
      .field('tags', 'algo,cc,revision')
      .attach('file', fakePdf, {
        filename: 'sujet-algo.pdf',
        contentType: 'application/pdf',
      })
      .expect(201);

    uploadedDocId = upload.body.id;
    uploadedStorageKey = upload.body.storageKey;
    assert.equal(upload.body.status, 'PENDING_REVIEW');
    assert.equal(upload.body.trustLevel, 'COMMUNITY');

    const publicListBefore = await request(app.getHttpServer())
      .get('/api/academic/documents')
      .query({ search: String(uniqueTag) })
      .expect(200);
    assert.equal(publicListBefore.body.items.length, 0);

    const teacherLogin = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({
        email: 'enseignant@iaicameroun.cm',
        password: 'CampusDev2026!',
      })
      .expect(200);
    teacherToken = teacherLogin.body.accessToken;

    const validated = await request(app.getHttpServer())
      .patch(`/api/academic/documents/${uploadedDocId}/validate`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        decision: 'APPROVED',
        note: 'Document conforme au programme.',
      })
      .expect(200);

    assert.equal(validated.body.status, 'APPROVED');
    assert.equal(validated.body.trustLevel, 'TEACHER_VALIDATED');

    const download = await request(app.getHttpServer())
      .get(`/api/academic/documents/${uploadedDocId}/download`)
      .expect(200);
    assert.ok(download.headers['content-type'].includes('application/pdf'));

    await request(app.getHttpServer())
      .post(`/api/academic/documents/${uploadedDocId}/favorite`)
      .set('Authorization', `Bearer ${studentAccessToken}`)
      .expect(201);

    const favs = await request(app.getHttpServer())
      .get('/api/academic/favorites')
      .set('Authorization', `Bearer ${studentAccessToken}`)
      .expect(200);
    assert.equal(favs.body.items.length, 1);

    const notifs = await request(app.getHttpServer())
      .get('/api/notifications')
      .set('Authorization', `Bearer ${studentAccessToken}`)
      .expect(200);
    assert.ok(notifs.body.unreadCount >= 1);
  });

  it('handles official news, comments, reactions, events, reporting and admin moderation', async () => {
    await request(app.getHttpServer())
      .post('/api/news')
      .set('Authorization', `Bearer ${studentAccessToken}`)
      .send({
        title: 'Tentative annonce officielle',
        content: 'Contenu non autorisé',
        category: 'ADMINISTRATION',
        isOfficial: true,
      })
      .expect(403);

    const adminLogin = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({
        email: 'admin@iaicameroun.cm',
        password: 'CampusDev2026!',
      })
      .expect(200);
    adminToken = adminLogin.body.accessToken;

    const postRes = await request(app.getHttpServer())
      .post('/api/news')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: `Calendrier examens ${uniqueTag}`,
        content: 'Les évaluations du semestre 1 débuteront lundi prochain.',
        category: 'ADMINISTRATION',
        isOfficial: true,
        isImportant: true,
      })
      .expect(201);
    createdPostId = postRes.body.id;

    const eventRes = await request(app.getHttpServer())
      .post('/api/events')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: `Conférence IA ${uniqueTag}`,
        eventType: 'CONFERENCE',
        location: 'Salle B2',
        startsAt: new Date(Date.now() + 86_400_000).toISOString(),
        isOfficial: true,
        postId: createdPostId,
      })
      .expect(201);
    createdEventId = eventRes.body.id;

    await request(app.getHttpServer())
      .post(`/api/news/${createdPostId}/comments`)
      .set('Authorization', `Bearer ${studentAccessToken}`)
      .send({ content: 'Merci pour la précision !' })
      .expect(201);

    const reactRes = await request(app.getHttpServer())
      .post(`/api/news/${createdPostId}/reactions`)
      .set('Authorization', `Bearer ${studentAccessToken}`)
      .send({ type: 'USEFUL' })
      .expect(201);
    assert.equal(reactRes.body.reacted, true);

    const reportRes = await request(app.getHttpServer())
      .post('/api/reports')
      .set('Authorization', `Bearer ${studentAccessToken}`)
      .send({
        targetType: 'POST',
        targetId: createdPostId,
        reason: 'OTHER',
        details: 'Test de signalement E2E',
      })
      .expect(201);
    createdReportId = reportRes.body.id;

    const modLogin = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({
        email: 'moderateur@iaicameroun.cm',
        password: 'CampusDev2026!',
      })
      .expect(200);
    moderatorToken = modLogin.body.accessToken;

    const resolved = await request(app.getHttpServer())
      .patch(`/api/admin/reports/${createdReportId}`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({
        status: 'DISMISSED',
        resolutionNote: 'Annonce officielle conforme.',
      })
      .expect(200);
    assert.equal(resolved.body.status, 'DISMISSED');

    const stats = await request(app.getHttpServer())
      .get('/api/admin/stats')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    assert.ok(stats.body.users.active >= 4);
    assert.ok(stats.body.academic.approvedDocuments >= 1);

    const logs = await request(app.getHttpServer())
      .get('/api/admin/audit-logs')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    assert.ok(logs.body.items.length > 0);
  });
});
