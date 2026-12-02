import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AccountStatus,
  CampusRole,
  DocumentStatus,
  NotificationType,
  PostStatus,
  Prisma,
  ReportStatus,
  ReportTargetType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { buildPagination, paginatedResponse } from '../common/dto/pagination-query.dto';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type {
  CreateReportDto,
  QueryAdminUsersDto,
  QueryAuditLogsDto,
  QueryReportsDto,
  ResolveReportDto,
  UpdateUserRolesDto,
  UpdateUserStatusDto,
} from './dto/admin.dto';

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async createReport(dto: CreateReportDto, reporterId: string) {
    await this.ensureReportTargetExists(dto.targetType, dto.targetId);

    const existingOpen = await this.prisma.report.findFirst({
      where: {
        reporterId,
        targetType: dto.targetType,
        targetId: dto.targetId,
        status: { in: [ReportStatus.OPEN, ReportStatus.IN_REVIEW] },
      },
    });
    if (existingOpen) {
      return existingOpen;
    }

    const report = await this.prisma.report.create({
      data: {
        reporterId,
        targetType: dto.targetType,
        targetId: dto.targetId,
        reason: dto.reason,
        details: dto.details?.trim() || null,
      },
    });

    await this.audit.log({
      actorId: reporterId,
      action: 'REPORT_CREATED',
      entityType: dto.targetType,
      entityId: dto.targetId,
      metadata: { reportId: report.id, reason: dto.reason },
    });

    return report;
  }

  async listReports(query: QueryReportsDto) {
    const { page, limit, skip, take } = buildPagination(
      query.page,
      query.limit,
    );

    const where: Prisma.ReportWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.targetType ? { targetType: query.targetType } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.report.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: {
          reporter: {
            select: {
              id: true,
              email: true,
              profile: { select: { firstName: true, lastName: true } },
            },
          },
          reviewedBy: {
            select: {
              id: true,
              email: true,
              profile: { select: { firstName: true, lastName: true } },
            },
          },
        },
      }),
      this.prisma.report.count({ where }),
    ]);

    return paginatedResponse(items, total, page, limit);
  }

  async resolveReport(
    reportId: string,
    dto: ResolveReportDto,
    reviewer: AuthenticatedUser,
  ) {
    const existing = await this.prisma.report.findUnique({
      where: { id: reportId },
    });
    if (!existing) {
      throw new NotFoundException('Signalement introuvable.');
    }

    const isTerminal =
      dto.status === ReportStatus.RESOLVED ||
      dto.status === ReportStatus.DISMISSED;

    if (dto.hideTarget && dto.status === ReportStatus.RESOLVED) {
      await this.hideReportedTarget(
        existing.targetType,
        existing.targetId,
        reviewer,
      );
    }

    const updated = await this.prisma.report.update({
      where: { id: reportId },
      data: {
        status: dto.status,
        reviewedById: reviewer.id,
        resolutionNote: dto.resolutionNote?.trim() || null,
        resolvedAt: isTerminal ? new Date() : null,
      },
    });

    await this.audit.log({
      actorId: reviewer.id,
      action: `REPORT_${dto.status}`,
      entityType: 'REPORT',
      entityId: reportId,
      metadata: {
        targetType: existing.targetType,
        targetId: existing.targetId,
        hideTarget: Boolean(dto.hideTarget),
      },
    });

    if (isTerminal && existing.reporterId !== reviewer.id) {
      await this.notifications.notifyUser({
        userId: existing.reporterId,
        type: NotificationType.REPORT_UPDATED,
        title: 'Suivi de votre signalement',
        body: `Votre signalement a été traité (${dto.status}).`,
        link: '/reports',
      });
    }

    return updated;
  }

  async listUsers(query: QueryAdminUsersDto) {
    const { page, limit, skip, take } = buildPagination(
      query.page,
      query.limit,
    );

    const where: Prisma.UserWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.role ? { roles: { some: { role: query.role } } } : {}),
      ...(query.search?.trim()
        ? {
            OR: [
              { email: { contains: query.search.trim(), mode: 'insensitive' } },
              {
                profile: {
                  firstName: {
                    contains: query.search.trim(),
                    mode: 'insensitive',
                  },
                },
              },
              {
                profile: {
                  lastName: {
                    contains: query.search.trim(),
                    mode: 'insensitive',
                  },
                },
              },
            ],
          }
        : {}),
    };

    const [users, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        select: {
          id: true,
          email: true,
          status: true,
          emailVerifiedAt: true,
          lastLoginAt: true,
          createdAt: true,
          roles: { select: { role: true } },
          profile: {
            select: {
              firstName: true,
              lastName: true,
              program: true,
              level: true,
              matricule: true,
            },
          },
        },
      }),
      this.prisma.user.count({ where }),
    ]);

    const items = users.map((u) => ({
      ...u,
      roles: u.roles.map((r) => r.role),
    }));

    return paginatedResponse(items, total, page, limit);
  }

  async updateUserStatus(
    targetUserId: string,
    dto: UpdateUserStatusDto,
    actor: AuthenticatedUser,
  ) {
    if (targetUserId === actor.id && dto.status === AccountStatus.SUSPENDED) {
      throw new BadRequestException(
        'Vous ne pouvez pas suspendre votre propre compte.',
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, status: true },
    });
    if (!user) {
      throw new NotFoundException('Utilisateur introuvable.');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.user.update({
        where: { id: targetUserId },
        data: {
          status: dto.status,
          ...(dto.status === AccountStatus.ACTIVE
            ? { emailVerifiedAt: new Date() }
            : {}),
        },
        select: { id: true, email: true, status: true },
      });

      if (dto.status === AccountStatus.SUSPENDED) {
        await tx.userSession.updateMany({
          where: { userId: targetUserId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }

      return result;
    });

    await this.audit.log({
      actorId: actor.id,
      action: 'ADMIN_USER_STATUS_UPDATED',
      entityType: 'USER',
      entityId: targetUserId,
      metadata: {
        previousStatus: user.status,
        newStatus: dto.status,
        reason: dto.reason ?? null,
      },
    });

    return updated;
  }

  async updateUserRoles(
    targetUserId: string,
    dto: UpdateUserRolesDto,
    actor: AuthenticatedUser,
  ) {
    const uniqueRoles = Array.from(new Set(dto.roles));

    if (
      targetUserId === actor.id &&
      !uniqueRoles.includes(CampusRole.SUPER_ADMIN)
    ) {
      throw new BadRequestException(
        'Vous ne pouvez pas retirer votre propre rôle SUPER_ADMIN.',
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true },
    });
    if (!user) {
      throw new NotFoundException('Utilisateur introuvable.');
    }

    await this.prisma.$transaction([
      this.prisma.userRole.deleteMany({ where: { userId: targetUserId } }),
      this.prisma.userRole.createMany({
        data: uniqueRoles.map((role) => ({ userId: targetUserId, role })),
      }),
    ]);

    await this.audit.log({
      actorId: actor.id,
      action: 'ADMIN_USER_ROLES_UPDATED',
      entityType: 'USER',
      entityId: targetUserId,
      metadata: { roles: uniqueRoles },
    });

    return { userId: targetUserId, roles: uniqueRoles };
  }

  async listAuditLogs(query: QueryAuditLogsDto) {
    const { page, limit, skip, take } = buildPagination(
      query.page,
      query.limit,
    );

    const where: Prisma.AuditLogWhereInput = {
      ...(query.action ? { action: query.action } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.actorId ? { actorId: query.actorId } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: {
          actor: {
            select: {
              id: true,
              email: true,
              profile: { select: { firstName: true, lastName: true } },
            },
          },
        },
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    return paginatedResponse(items, total, page, limit);
  }

  async getStats() {
    const [
      totalUsers,
      activeUsers,
      pendingUsers,
      approvedDocuments,
      pendingDocuments,
      downloadAggregate,
      publishedPosts,
      upcomingEvents,
      openReports,
    ] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.user.count({ where: { status: AccountStatus.ACTIVE } }),
      this.prisma.user.count({
        where: { status: AccountStatus.PENDING_VERIFICATION },
      }),
      this.prisma.academicDocument.count({
        where: { status: DocumentStatus.APPROVED },
      }),
      this.prisma.academicDocument.count({
        where: { status: DocumentStatus.PENDING_REVIEW },
      }),
      this.prisma.academicDocument.aggregate({
        _sum: { downloadCount: true },
      }),
      this.prisma.post.count({ where: { status: PostStatus.PUBLISHED } }),
      this.prisma.campusEvent.count({
        where: { startsAt: { gte: new Date() } },
      }),
      this.prisma.report.count({
        where: { status: { in: [ReportStatus.OPEN, ReportStatus.IN_REVIEW] } },
      }),
    ]);

    return {
      users: {
        total: totalUsers,
        active: activeUsers,
        pendingVerification: pendingUsers,
      },
      academic: {
        approvedDocuments,
        pendingDocuments,
        totalDownloads: downloadAggregate._sum.downloadCount ?? 0,
      },
      news: {
        publishedPosts,
        upcomingEvents,
      },
      moderation: {
        openReports,
      },
    };
  }

  private async ensureReportTargetExists(
    targetType: ReportTargetType,
    targetId: string,
  ) {
    let exists = false;
    switch (targetType) {
      case ReportTargetType.DOCUMENT:
        exists = Boolean(
          await this.prisma.academicDocument.findUnique({
            where: { id: targetId },
            select: { id: true },
          }),
        );
        break;
      case ReportTargetType.POST:
        exists = Boolean(
          await this.prisma.post.findUnique({
            where: { id: targetId },
            select: { id: true },
          }),
        );
        break;
      case ReportTargetType.COMMENT:
        exists = Boolean(
          await this.prisma.postComment.findUnique({
            where: { id: targetId },
            select: { id: true },
          }),
        );
        break;
      case ReportTargetType.USER:
        exists = Boolean(
          await this.prisma.user.findUnique({
            where: { id: targetId },
            select: { id: true },
          }),
        );
        break;
    }

    if (!exists) {
      throw new NotFoundException('Contenu ou utilisateur signalé introuvable.');
    }
  }

  private async hideReportedTarget(
    targetType: ReportTargetType,
    targetId: string,
    reviewer: AuthenticatedUser,
  ) {
    switch (targetType) {
      case ReportTargetType.DOCUMENT:
        await this.prisma.academicDocument.updateMany({
          where: { id: targetId },
          data: { status: DocumentStatus.ARCHIVED },
        });
        break;
      case ReportTargetType.POST:
        await this.prisma.post.updateMany({
          where: { id: targetId },
          data: { status: PostStatus.HIDDEN },
        });
        break;
      case ReportTargetType.COMMENT:
        await this.prisma.postComment.updateMany({
          where: { id: targetId },
          data: { isHidden: true },
        });
        break;
      case ReportTargetType.USER:
        if (
          !reviewer.roles.includes(CampusRole.ADMINISTRATION) &&
          !reviewer.roles.includes(CampusRole.SUPER_ADMIN)
        ) {
          throw new ForbiddenException(
            'Seule l’administration peut suspendre un compte utilisateur.',
          );
        }
        await this.prisma.user.updateMany({
          where: { id: targetId },
          data: { status: AccountStatus.SUSPENDED },
        });
        break;
    }
  }
}
