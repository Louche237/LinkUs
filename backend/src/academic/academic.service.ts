import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CampusRole,
  DocumentStatus,
  DocumentTrustLevel,
  NotificationType,
  Prisma,
  RevisionAction,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import {
  buildPagination,
  paginatedResponse,
  type PaginationQueryDto,
} from '../common/dto/pagination-query.dto';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import type {
  CreateDocumentDto,
  QueryDocumentsDto,
  ValidateDocumentDto,
} from './dto/documents.dto';
import type {
  CreateAcademicYearDto,
  CreateLevelDto,
  CreateProgramDto,
  CreateSubjectDto,
  QuerySubjectsDto,
} from './dto/taxonomy.dto';

const REVIEWER_ROLES: CampusRole[] = [
  CampusRole.TEACHER,
  CampusRole.MODERATOR,
  CampusRole.ADMINISTRATION,
  CampusRole.SUPER_ADMIN,
];

const OFFICIAL_ROLES: CampusRole[] = [
  CampusRole.ADMINISTRATION,
  CampusRole.SUPER_ADMIN,
];

@Injectable()
export class AcademicService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  listPrograms() {
    return this.prisma.academicProgram.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
    });
  }

  async createProgram(dto: CreateProgramDto, actorId: string) {
    const code = dto.code.trim().toUpperCase();
    const existing = await this.prisma.academicProgram.findUnique({
      where: { code },
    });
    if (existing) {
      throw new ConflictException('Ce code de filière existe déjà.');
    }
    const program = await this.prisma.academicProgram.create({
      data: {
        code,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
      },
    });
    await this.audit.log({
      actorId,
      action: 'ACADEMIC_PROGRAM_CREATED',
      entityType: 'ACADEMIC_PROGRAM',
      entityId: program.id,
      metadata: { code },
    });
    return program;
  }

  listLevels() {
    return this.prisma.academicLevel.findMany({
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
    });
  }

  async createLevel(dto: CreateLevelDto, actorId: string) {
    const code = dto.code.trim().toUpperCase();
    const existing = await this.prisma.academicLevel.findUnique({
      where: { code },
    });
    if (existing) {
      throw new ConflictException('Ce code de niveau existe déjà.');
    }
    const level = await this.prisma.academicLevel.create({
      data: {
        code,
        name: dto.name.trim(),
        cycle: dto.cycle.trim().toUpperCase(),
        sortOrder: dto.sortOrder ?? 0,
      },
    });
    await this.audit.log({
      actorId,
      action: 'ACADEMIC_LEVEL_CREATED',
      entityType: 'ACADEMIC_LEVEL',
      entityId: level.id,
      metadata: { code },
    });
    return level;
  }

  listAcademicYears() {
    return this.prisma.academicYear.findMany({
      orderBy: { label: 'desc' },
    });
  }

  async createAcademicYear(dto: CreateAcademicYearDto, actorId: string) {
    const label = dto.label.trim();
    const existing = await this.prisma.academicYear.findUnique({
      where: { label },
    });
    if (existing) {
      throw new ConflictException('Cette année académique existe déjà.');
    }

    const year = await this.prisma.$transaction(async (tx) => {
      if (dto.isCurrent) {
        await tx.academicYear.updateMany({
          where: { isCurrent: true },
          data: { isCurrent: false },
        });
      }
      return tx.academicYear.create({
        data: { label, isCurrent: Boolean(dto.isCurrent) },
      });
    });

    await this.audit.log({
      actorId,
      action: 'ACADEMIC_YEAR_CREATED',
      entityType: 'ACADEMIC_YEAR',
      entityId: year.id,
      metadata: { label },
    });
    return year;
  }

  listSubjects(query: QuerySubjectsDto) {
    return this.prisma.subject.findMany({
      where: {
        isActive: true,
        ...(query.programId ? { programId: query.programId } : {}),
        ...(query.levelId ? { levelId: query.levelId } : {}),
        ...(query.semester ? { semester: query.semester } : {}),
      },
      include: {
        program: { select: { id: true, code: true, name: true } },
        level: { select: { id: true, code: true, name: true } },
      },
      orderBy: [{ code: 'asc' }, { name: 'asc' }],
    });
  }

  async createSubject(dto: CreateSubjectDto, actorId: string) {
    const [program, level] = await Promise.all([
      this.prisma.academicProgram.findUnique({ where: { id: dto.programId } }),
      this.prisma.academicLevel.findUnique({ where: { id: dto.levelId } }),
    ]);
    if (!program) throw new NotFoundException('Filière introuvable.');
    if (!level) throw new NotFoundException('Niveau introuvable.');

    const code = dto.code.trim().toUpperCase();
    const existing = await this.prisma.subject.findUnique({
      where: {
        code_programId_levelId: {
          code,
          programId: dto.programId,
          levelId: dto.levelId,
        },
      },
    });
    if (existing) {
      throw new ConflictException(
        'Cette matière existe déjà pour cette filière et ce niveau.',
      );
    }

    const subject = await this.prisma.subject.create({
      data: {
        code,
        name: dto.name.trim(),
        semester: dto.semester,
        programId: dto.programId,
        levelId: dto.levelId,
      },
      include: {
        program: { select: { id: true, code: true, name: true } },
        level: { select: { id: true, code: true, name: true } },
      },
    });

    await this.audit.log({
      actorId,
      action: 'ACADEMIC_SUBJECT_CREATED',
      entityType: 'SUBJECT',
      entityId: subject.id,
      metadata: { code },
    });
    return subject;
  }

  async listDocuments(
    query: QueryDocumentsDto,
    currentUser?: AuthenticatedUser,
  ) {
    const { page, limit, skip, take } = buildPagination(
      query.page,
      query.limit,
    );
    const isReviewer = this.hasAnyRole(currentUser, REVIEWER_ROLES);

    const where: Prisma.AcademicDocumentWhereInput = {};

    if (query.mine) {
      if (!currentUser) {
        throw new ForbiddenException(
          'Authentification requise pour consulter vos dépôts.',
        );
      }
      where.authorId = currentUser.id;
      if (query.status) {
        where.status = query.status;
      }
    } else if (query.status && query.status !== DocumentStatus.APPROVED) {
      if (!isReviewer) {
        throw new ForbiddenException(
          'Accès restreint aux documents non publiés.',
        );
      }
      where.status = query.status;
    } else {
      where.status = DocumentStatus.APPROVED;
    }

    if (query.subjectId) where.subjectId = query.subjectId;
    if (query.academicYearId) where.academicYearId = query.academicYearId;
    if (query.semester) where.semester = query.semester;
    if (query.documentType) where.documentType = query.documentType;
    if (query.examSession) where.examSession = query.examSession;
    if (query.trustLevel) where.trustLevel = query.trustLevel;

    if (query.programId || query.levelId) {
      where.subject = {
        ...(query.programId ? { programId: query.programId } : {}),
        ...(query.levelId ? { levelId: query.levelId } : {}),
      };
    }

    if (query.search?.trim()) {
      const term = query.search.trim();
      where.OR = [
        { title: { contains: term, mode: 'insensitive' } },
        { description: { contains: term, mode: 'insensitive' } },
        { tags: { has: term.toLowerCase() } },
        { subject: { name: { contains: term, mode: 'insensitive' } } },
        { subject: { code: { contains: term, mode: 'insensitive' } } },
      ];
    }

    const orderBy: Prisma.AcademicDocumentOrderByWithRelationInput =
      query.sortBy === 'oldest'
        ? { createdAt: 'asc' }
        : query.sortBy === 'downloads'
          ? { downloadCount: 'desc' }
          : { createdAt: 'desc' };

    const [docs, total] = await Promise.all([
      this.prisma.academicDocument.findMany({
        where,
        orderBy,
        skip,
        take,
        include: {
          subject: {
            include: {
              program: { select: { id: true, code: true, name: true } },
              level: { select: { id: true, code: true, name: true } },
            },
          },
          academicYear: { select: { id: true, label: true } },
          author: {
            select: {
              id: true,
              profile: { select: { firstName: true, lastName: true } },
            },
          },
          validatedBy: {
            select: {
              id: true,
              profile: { select: { firstName: true, lastName: true } },
            },
          },
          ...(currentUser
            ? {
                favorites: {
                  where: { userId: currentUser.id },
                  select: { userId: true },
                },
              }
            : {}),
        },
      }),
      this.prisma.academicDocument.count({ where }),
    ]);

    const items = docs.map((doc) => {
      const { favorites, ...rest } = doc as typeof doc & {
        favorites?: { userId: string }[];
      };
      return {
        ...rest,
        isFavorite: Boolean(favorites && favorites.length > 0),
      };
    });

    return paginatedResponse(items, total, page, limit);
  }

  async getDocument(documentId: string, currentUser?: AuthenticatedUser) {
    const doc = await this.prisma.academicDocument.findUnique({
      where: { id: documentId },
      include: {
        subject: {
          include: {
            program: true,
            level: true,
          },
        },
        academicYear: true,
        author: {
          select: {
            id: true,
            profile: { select: { firstName: true, lastName: true } },
          },
        },
        validatedBy: {
          select: {
            id: true,
            profile: { select: { firstName: true, lastName: true } },
          },
        },
        revisions: {
          orderBy: { createdAt: 'desc' },
          include: {
            actor: {
              select: {
                id: true,
                profile: { select: { firstName: true, lastName: true } },
              },
            },
          },
        },
      },
    });

    if (!doc) {
      throw new NotFoundException('Document académique introuvable.');
    }

    this.ensureCanAccessDocument(doc, currentUser);

    if (doc.status === DocumentStatus.APPROVED) {
      await this.prisma.academicDocument.update({
        where: { id: documentId },
        data: { viewCount: { increment: 1 } },
      });
    }

    const isFavorite = currentUser
      ? Boolean(
          await this.prisma.documentFavorite.findUnique({
            where: {
              userId_documentId: { userId: currentUser.id, documentId },
            },
          }),
        )
      : false;

    return {
      ...doc,
      isFavorite,
    };
  }

  async uploadDocument(
    dto: CreateDocumentDto,
    file: Express.Multer.File,
    currentUser: AuthenticatedUser,
  ) {
    const [subject, academicYear] = await Promise.all([
      this.prisma.subject.findUnique({ where: { id: dto.subjectId } }),
      this.prisma.academicYear.findUnique({
        where: { id: dto.academicYearId },
      }),
    ]);

    if (!subject) throw new NotFoundException('Matière introuvable.');
    if (!academicYear) {
      throw new NotFoundException('Année académique introuvable.');
    }

    const stored = await this.storage.saveAcademicFile(file);

    const isOfficialAuthor = this.hasAnyRole(currentUser, OFFICIAL_ROLES);
    const isTeacher = currentUser.roles.includes(CampusRole.TEACHER);

    let initialStatus: DocumentStatus = DocumentStatus.PENDING_REVIEW;
    let trustLevel: DocumentTrustLevel = DocumentTrustLevel.COMMUNITY;

    if (isOfficialAuthor) {
      initialStatus = DocumentStatus.APPROVED;
      trustLevel = dto.trustLevel ?? DocumentTrustLevel.OFFICIAL;
    } else if (isTeacher) {
      initialStatus = DocumentStatus.APPROVED;
      trustLevel =
        dto.trustLevel === DocumentTrustLevel.COMMUNITY
          ? DocumentTrustLevel.COMMUNITY
          : DocumentTrustLevel.TEACHER_VALIDATED;
    } else if (dto.trustLevel && dto.trustLevel !== DocumentTrustLevel.COMMUNITY) {
      throw new ForbiddenException(
        'Seuls les enseignants et l’administration peuvent publier un document officiel ou validé.',
      );
    }

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const doc = await tx.academicDocument.create({
          data: {
            title: dto.title.trim(),
            description: dto.description?.trim() || null,
            documentType: dto.documentType,
            examSession: dto.examSession ?? 'NONE',
            semester: dto.semester,
            trustLevel,
            status: initialStatus,
            subjectId: dto.subjectId,
            academicYearId: dto.academicYearId,
            authorId: currentUser.id,
            validatedById:
              initialStatus === DocumentStatus.APPROVED ? currentUser.id : null,
            validatedAt:
              initialStatus === DocumentStatus.APPROVED ? new Date() : null,
            fileName: stored.fileName,
            storageKey: stored.storageKey,
            mimeType: stored.mimeType,
            fileSize: stored.fileSize,
            checksumSha256: stored.checksumSha256,
            tags: (dto.tags ?? []).map((t) => t.toLowerCase()),
          },
          include: {
            subject: { include: { program: true, level: true } },
            academicYear: true,
          },
        });

        await tx.documentRevision.create({
          data: {
            documentId: doc.id,
            actorId: currentUser.id,
            action: RevisionAction.SUBMITTED,
            newStatus: initialStatus,
            note:
              initialStatus === DocumentStatus.APPROVED
                ? 'Publication directe par compte habilité.'
                : 'Dépôt soumis à validation.',
          },
        });

        return doc;
      });

      await this.audit.log({
        actorId: currentUser.id,
        action: 'ACADEMIC_DOCUMENT_UPLOADED',
        entityType: 'ACADEMIC_DOCUMENT',
        entityId: created.id,
        metadata: { status: initialStatus, trustLevel },
      });

      return created;
    } catch (error) {
      await this.storage.deleteFile(stored.storageKey);
      throw error;
    }
  }

  async validateDocument(
    documentId: string,
    dto: ValidateDocumentDto,
    reviewer: AuthenticatedUser,
  ) {
    const existing = await this.prisma.academicDocument.findUnique({
      where: { id: documentId },
    });
    if (!existing) {
      throw new NotFoundException('Document académique introuvable.');
    }

    if (
      dto.decision === DocumentStatus.REJECTED &&
      !dto.note?.trim()
    ) {
      throw new BadRequestException(
        'Un motif est requis lors du rejet d’un document.',
      );
    }

    let nextTrust = existing.trustLevel;
    if (dto.trustLevel) {
      if (
        dto.trustLevel === DocumentTrustLevel.OFFICIAL &&
        !this.hasAnyRole(reviewer, OFFICIAL_ROLES)
      ) {
        throw new ForbiddenException(
          'Seule l’administration peut attribuer le statut officiel.',
        );
      }
      nextTrust = dto.trustLevel;
    } else if (
      dto.decision === DocumentStatus.APPROVED &&
      reviewer.roles.includes(CampusRole.TEACHER) &&
      existing.trustLevel === DocumentTrustLevel.COMMUNITY
    ) {
      nextTrust = DocumentTrustLevel.TEACHER_VALIDATED;
    }

    const actionMap: Record<
      ValidateDocumentDto['decision'],
      RevisionAction
    > = {
      APPROVED: RevisionAction.APPROVED,
      REJECTED: RevisionAction.REJECTED,
      ARCHIVED: RevisionAction.ARCHIVED,
    };

    const updated = await this.prisma.$transaction(async (tx) => {
      const doc = await tx.academicDocument.update({
        where: { id: documentId },
        data: {
          status: dto.decision,
          trustLevel: nextTrust,
          validatedById: reviewer.id,
          validatedAt: new Date(),
          rejectionReason:
            dto.decision === DocumentStatus.REJECTED
              ? dto.note?.trim() || null
              : null,
        },
        include: {
          subject: { include: { program: true, level: true } },
          academicYear: true,
        },
      });

      await tx.documentRevision.create({
        data: {
          documentId,
          actorId: reviewer.id,
          action: actionMap[dto.decision],
          previousStatus: existing.status,
          newStatus: dto.decision,
          note: dto.note?.trim() || null,
        },
      });

      return doc;
    });

    await this.audit.log({
      actorId: reviewer.id,
      action: `ACADEMIC_DOCUMENT_${dto.decision}`,
      entityType: 'ACADEMIC_DOCUMENT',
      entityId: documentId,
      metadata: { trustLevel: nextTrust, note: dto.note ?? null },
    });

    if (existing.authorId !== reviewer.id) {
      if (dto.decision === DocumentStatus.APPROVED) {
        await this.notifications.notifyUser({
          userId: existing.authorId,
          type: NotificationType.DOCUMENT_VALIDATED,
          title: 'Document académique validé',
          body: `Votre document « ${existing.title} » a été validé et publié dans la bibliothèque.`,
          link: `/academic/documents/${documentId}`,
        });
      } else if (dto.decision === DocumentStatus.REJECTED) {
        await this.notifications.notifyUser({
          userId: existing.authorId,
          type: NotificationType.DOCUMENT_REJECTED,
          title: 'Document académique refusé',
          body: `Votre document « ${existing.title} » n’a pas été retenu : ${dto.note}`,
          link: `/academic/documents/${documentId}`,
        });
      }
    }

    return updated;
  }

  async prepareDownload(
    documentId: string,
    currentUser?: AuthenticatedUser,
  ) {
    const doc = await this.prisma.academicDocument.findUnique({
      where: { id: documentId },
    });
    if (!doc) {
      throw new NotFoundException('Document académique introuvable.');
    }

    this.ensureCanAccessDocument(doc, currentUser);

    const stream = this.storage.openReadStream(doc.storageKey);

    await this.prisma.academicDocument.update({
      where: { id: documentId },
      data: { downloadCount: { increment: 1 } },
    });

    return {
      stream,
      fileName: doc.fileName,
      mimeType: doc.mimeType,
      fileSize: doc.fileSize,
    };
  }

  async addFavorite(userId: string, documentId: string) {
    const doc = await this.prisma.academicDocument.findUnique({
      where: { id: documentId },
      select: { id: true, status: true },
    });
    if (!doc || doc.status !== DocumentStatus.APPROVED) {
      throw new NotFoundException('Document publié introuvable.');
    }

    await this.prisma.documentFavorite.upsert({
      where: { userId_documentId: { userId, documentId } },
      update: {},
      create: { userId, documentId },
    });

    return { documentId, isFavorite: true };
  }

  async removeFavorite(userId: string, documentId: string) {
    await this.prisma.documentFavorite.deleteMany({
      where: { userId, documentId },
    });
    return { documentId, isFavorite: false };
  }

  async listFavorites(userId: string, query: PaginationQueryDto) {
    const { page, limit, skip, take } = buildPagination(
      query.page,
      query.limit,
    );

    const where: Prisma.DocumentFavoriteWhereInput = {
      userId,
      document: { status: DocumentStatus.APPROVED },
    };

    const [rows, total] = await Promise.all([
      this.prisma.documentFavorite.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: {
          document: {
            include: {
              subject: {
                include: {
                  program: { select: { id: true, code: true, name: true } },
                  level: { select: { id: true, code: true, name: true } },
                },
              },
              academicYear: { select: { id: true, label: true } },
            },
          },
        },
      }),
      this.prisma.documentFavorite.count({ where }),
    ]);

    const items = rows.map((row) => ({
      ...row.document,
      favoritedAt: row.createdAt,
      isFavorite: true,
    }));

    return paginatedResponse(items, total, page, limit);
  }

  private ensureCanAccessDocument(
    doc: { status: DocumentStatus; authorId: string },
    currentUser?: AuthenticatedUser,
  ) {
    if (doc.status === DocumentStatus.APPROVED) {
      return;
    }

    const isOwner = currentUser?.id === doc.authorId;
    const isReviewer = this.hasAnyRole(currentUser, REVIEWER_ROLES);

    if (!isOwner && !isReviewer) {
      throw new ForbiddenException(
        'Ce document n’est pas encore accessible publiquement.',
      );
    }
  }

  private hasAnyRole(
    user: AuthenticatedUser | undefined,
    roles: CampusRole[],
  ): boolean {
    if (!user) return false;
    if (user.roles.includes(CampusRole.SUPER_ADMIN)) return true;
    return roles.some((role) => user.roles.includes(role));
  }
}
