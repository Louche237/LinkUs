import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { DocumentStatus, PostStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { hashPassword, verifyPassword } from '../common/utils/password.util';
import { PrismaService } from '../prisma/prisma.service';
import type { ChangePasswordDto } from './dto/change-password.dto';
import type { UpdateProfileDto } from './dto/update-profile.dto';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async getMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        status: true,
        emailVerifiedAt: true,
        lastLoginAt: true,
        createdAt: true,
        roles: { select: { role: true, grantedAt: true } },
        profile: {
          include: {
            academicProgram: true,
            academicLevel: true,
          },
        },
        notificationPreference: true,
      },
    });

    if (!user) {
      throw new NotFoundException('Utilisateur introuvable.');
    }

    return {
      ...user,
      roles: user.roles.map((r) => r.role),
    };
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    if (dto.matricule !== undefined) {
      const existing = await this.prisma.profile.findFirst({
        where: {
          matricule: dto.matricule.trim(),
          userId: { not: userId },
        },
        select: { userId: true },
      });
      if (existing) {
        throw new ConflictException('Ce matricule est déjà utilisé.');
      }
    }

    const [programRecord, levelRecord] = await Promise.all([
      dto.programId
        ? this.prisma.academicProgram.findUnique({
            where: { id: dto.programId },
            select: { id: true, name: true },
          })
        : Promise.resolve(null),
      dto.levelId
        ? this.prisma.academicLevel.findUnique({
            where: { id: dto.levelId },
            select: { id: true, name: true },
          })
        : Promise.resolve(null),
    ]);

    if (dto.programId && !programRecord) {
      throw new BadRequestException('Filière introuvable.');
    }
    if (dto.levelId && !levelRecord) {
      throw new BadRequestException('Niveau académique introuvable.');
    }

    const profile = await this.prisma.profile.update({
      where: { userId },
      data: {
        ...(dto.firstName !== undefined
          ? { firstName: dto.firstName.trim() }
          : {}),
        ...(dto.lastName !== undefined
          ? { lastName: dto.lastName.trim() }
          : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone.trim() || null } : {}),
        ...(dto.matricule !== undefined
          ? { matricule: dto.matricule.trim() || null }
          : {}),
        ...(dto.program !== undefined
          ? { program: dto.program.trim() || null }
          : programRecord
            ? { program: programRecord.name }
            : {}),
        ...(dto.level !== undefined
          ? { level: dto.level.trim() || null }
          : levelRecord
            ? { level: levelRecord.name }
            : {}),
        ...(dto.programId !== undefined ? { programId: dto.programId } : {}),
        ...(dto.levelId !== undefined ? { levelId: dto.levelId } : {}),
        ...(dto.bio !== undefined ? { bio: dto.bio.trim() || null } : {}),
        ...(dto.avatarUrl !== undefined
          ? { avatarUrl: dto.avatarUrl.trim() || null }
          : {}),
      },
      include: {
        academicProgram: true,
        academicLevel: true,
      },
    });

    return profile;
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, passwordHash: true },
    });

    if (!user) {
      throw new NotFoundException('Utilisateur introuvable.');
    }

    const valid = await verifyPassword(dto.currentPassword, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Le mot de passe actuel est incorrect.');
    }

    const passwordHash = await hashPassword(dto.newPassword);

    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: { passwordHash },
      }),
      this.prisma.userSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    await this.audit.log({
      actorId: userId,
      action: 'USER_PASSWORD_CHANGED',
      entityType: 'USER',
      entityId: userId,
    });

    return {
      message: 'Mot de passe mis à jour. Veuillez vous reconnecter.',
    };
  }

  async getDashboard(userId: string) {
    const profile = await this.prisma.profile.findUnique({
      where: { userId },
      select: { programId: true, levelId: true, program: true, level: true },
    });

    const subjectFilter =
      profile?.programId || profile?.levelId
        ? {
            ...(profile.programId ? { programId: profile.programId } : {}),
            ...(profile.levelId ? { levelId: profile.levelId } : {}),
          }
        : undefined;

    const [
      recentDocuments,
      recentNews,
      upcomingEvents,
      unreadNotificationsCount,
      favoritesCount,
    ] = await Promise.all([
      this.prisma.academicDocument.findMany({
        where: {
          status: DocumentStatus.APPROVED,
          ...(subjectFilter ? { subject: subjectFilter } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 6,
        include: {
          subject: {
            include: { program: true, level: true },
          },
          academicYear: true,
        },
      }),
      this.prisma.post.findMany({
        where: { status: PostStatus.PUBLISHED },
        orderBy: [{ isPinned: 'desc' }, { publishedAt: 'desc' }],
        take: 5,
        include: {
          author: {
            select: {
              id: true,
              profile: { select: { firstName: true, lastName: true } },
            },
          },
          _count: { select: { comments: true, reactions: true } },
        },
      }),
      this.prisma.campusEvent.findMany({
        where: { startsAt: { gte: new Date() } },
        orderBy: { startsAt: 'asc' },
        take: 5,
      }),
      this.prisma.notification.count({
        where: { userId, isRead: false },
      }),
      this.prisma.documentFavorite.count({
        where: { userId },
      }),
    ]);

    return {
      profile,
      recentDocuments,
      recentNews,
      upcomingEvents,
      unreadNotificationsCount,
      favoritesCount,
    };
  }
}
