import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  AccountStatus,
  CampusRole,
  TokenType,
  type Prisma,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { hashPassword, verifyPassword } from '../common/utils/password.util';
import { generateOpaqueToken, hashToken } from '../common/utils/token.util';
import type { Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import type {
  EmailRequestDto,
  RefreshTokenDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from './dto/auth-tokens.dto';
import type { LoginDto } from './dto/login.dto';
import type { RegisterDto } from './dto/register.dto';

export interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
}

const userSummarySelect = {
  id: true,
  email: true,
  status: true,
  emailVerifiedAt: true,
  createdAt: true,
  roles: { select: { role: true } },
  profile: {
    select: {
      firstName: true,
      lastName: true,
      phone: true,
      matricule: true,
      program: true,
      level: true,
      programId: true,
      levelId: true,
      bio: true,
      avatarUrl: true,
    },
  },
} satisfies Prisma.UserSelect;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService<Env, true>,
    private readonly audit: AuditService,
  ) {}

  async register(dto: RegisterDto, meta: RequestMeta) {
    const normalizedEmail = dto.email.trim().toLowerCase();

    const existing = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException('Cette adresse e-mail est déjà utilisée.');
    }

    if (dto.matricule) {
      const existingMatricule = await this.prisma.profile.findUnique({
        where: { matricule: dto.matricule.trim() },
        select: { userId: true },
      });
      if (existingMatricule) {
        throw new ConflictException('Ce matricule est déjà enregistré.');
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

    const passwordHash = await hashPassword(dto.password);

    const user = await this.prisma.user.create({
      data: {
        email: normalizedEmail,
        passwordHash,
        status: AccountStatus.PENDING_VERIFICATION,
        roles: {
          create: { role: CampusRole.STUDENT },
        },
        notificationPreference: {
          create: {},
        },
        profile: {
          create: {
            firstName: dto.firstName.trim(),
            lastName: dto.lastName.trim(),
            phone: dto.phone?.trim() || null,
            matricule: dto.matricule?.trim() || null,
            program: dto.program?.trim() || programRecord?.name || null,
            level: dto.level?.trim() || levelRecord?.name || null,
            programId: programRecord?.id ?? null,
            levelId: levelRecord?.id ?? null,
            privacyConsentAt: new Date(),
          },
        },
      },
      select: userSummarySelect,
    });

    const verificationToken = await this.issueVerificationToken(
      user.id,
      TokenType.EMAIL_VERIFICATION,
      24 * 60 * 60 * 1000,
    );

    await this.audit.log({
      actorId: user.id,
      action: 'AUTH_REGISTERED',
      entityType: 'USER',
      entityId: user.id,
      ipAddress: meta.ipAddress,
    });

    const isProd = this.config.get('NODE_ENV', { infer: true }) === 'production';

    return {
      message:
        'Inscription enregistrée. Veuillez vérifier votre adresse e-mail pour activer votre compte.',
      user: this.serializeUser(user),
      ...(isProd ? {} : { devVerificationToken: verificationToken }),
    };
  }

  async verifyEmail(dto: VerifyEmailDto, meta: RequestMeta) {
    const tokenHash = hashToken(dto.token.trim());
    const record = await this.prisma.verificationToken.findUnique({
      where: { tokenHash },
    });

    if (
      !record ||
      record.type !== TokenType.EMAIL_VERIFICATION ||
      record.usedAt !== null ||
      record.expiresAt < new Date()
    ) {
      throw new BadRequestException(
        'Jeton de vérification invalide ou expiré.',
      );
    }

    await this.prisma.$transaction([
      this.prisma.verificationToken.update({
        where: { id: record.id },
        data: { usedAt: new Date() },
      }),
      this.prisma.user.update({
        where: { id: record.userId },
        data: {
          status: AccountStatus.ACTIVE,
          emailVerifiedAt: new Date(),
        },
      }),
    ]);

    await this.audit.log({
      actorId: record.userId,
      action: 'AUTH_EMAIL_VERIFIED',
      entityType: 'USER',
      entityId: record.userId,
      ipAddress: meta.ipAddress,
    });

    return { message: 'Adresse e-mail vérifiée. Votre compte est désormais actif.' };
  }

  async resendVerification(dto: EmailRequestDto) {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, status: true },
    });

    let devToken: string | undefined;
    if (user && user.status === AccountStatus.PENDING_VERIFICATION) {
      devToken = await this.issueVerificationToken(
        user.id,
        TokenType.EMAIL_VERIFICATION,
        24 * 60 * 60 * 1000,
      );
    }

    const isProd = this.config.get('NODE_ENV', { infer: true }) === 'production';

    return {
      message:
        'Si un compte en attente de vérification correspond à cette adresse, un nouveau lien a été généré.',
      ...(!isProd && devToken ? { devVerificationToken: devToken } : {}),
    };
  }

  async login(dto: LoginDto, meta: RequestMeta) {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        ...userSummarySelect,
        passwordHash: true,
      },
    });

    if (!user) {
      throw new UnauthorizedException('Identifiants invalides.');
    }

    const validPassword = await verifyPassword(dto.password, user.passwordHash);
    if (!validPassword) {
      throw new UnauthorizedException('Identifiants invalides.');
    }

    if (user.status === AccountStatus.PENDING_VERIFICATION) {
      throw new ForbiddenException(
        'Votre compte n’est pas encore vérifié. Consultez votre e-mail de confirmation.',
      );
    }

    if (user.status === AccountStatus.SUSPENDED) {
      throw new ForbiddenException(
        'Votre compte est suspendu. Contactez l’administration.',
      );
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    await this.audit.log({
      actorId: user.id,
      action: 'AUTH_LOGIN',
      entityType: 'USER',
      entityId: user.id,
      ipAddress: meta.ipAddress,
    });

    return this.issueSessionTokens(user, meta);
  }

  async refresh(dto: RefreshTokenDto, meta: RequestMeta) {
    const tokenHash = hashToken(dto.refreshToken.trim());
    const session = await this.prisma.userSession.findFirst({
      where: {
        refreshTokenHash: tokenHash,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      include: {
        user: {
          select: userSummarySelect,
        },
      },
    });

    if (!session) {
      throw new UnauthorizedException('Session expirée ou invalide.');
    }

    if (session.user.status !== AccountStatus.ACTIVE) {
      await this.prisma.userSession.update({
        where: { id: session.id },
        data: { revokedAt: new Date() },
      });
      throw new ForbiddenException('Ce compte n’est plus actif.');
    }

    await this.prisma.userSession.update({
      where: { id: session.id },
      data: { revokedAt: new Date() },
    });

    return this.issueSessionTokens(session.user, meta);
  }

  async logout(dto: RefreshTokenDto) {
    const tokenHash = hashToken(dto.refreshToken.trim());
    await this.prisma.userSession.updateMany({
      where: { refreshTokenHash: tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    return { message: 'Déconnexion effectuée.' };
  }

  async logoutAll(userId: string) {
    await this.prisma.userSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    return { message: 'Toutes les sessions actives ont été fermées.' };
  }

  async forgotPassword(dto: EmailRequestDto, meta: RequestMeta) {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, status: true },
    });

    let devResetToken: string | undefined;
    if (user && user.status !== AccountStatus.SUSPENDED) {
      devResetToken = await this.issueVerificationToken(
        user.id,
        TokenType.PASSWORD_RESET,
        60 * 60 * 1000,
      );

      await this.audit.log({
        actorId: user.id,
        action: 'AUTH_PASSWORD_RESET_REQUESTED',
        entityType: 'USER',
        entityId: user.id,
        ipAddress: meta.ipAddress,
      });
    }

    const isProd = this.config.get('NODE_ENV', { infer: true }) === 'production';

    return {
      message:
        'Si un compte existe avec cette adresse e-mail, les instructions de réinitialisation ont été générées.',
      ...(!isProd && devResetToken ? { devResetToken } : {}),
    };
  }

  async resetPassword(dto: ResetPasswordDto, meta: RequestMeta) {
    const tokenHash = hashToken(dto.token.trim());
    const record = await this.prisma.verificationToken.findUnique({
      where: { tokenHash },
    });

    if (
      !record ||
      record.type !== TokenType.PASSWORD_RESET ||
      record.usedAt !== null ||
      record.expiresAt < new Date()
    ) {
      throw new BadRequestException(
        'Jeton de réinitialisation invalide ou expiré.',
      );
    }

    const passwordHash = await hashPassword(dto.newPassword);

    await this.prisma.$transaction([
      this.prisma.verificationToken.update({
        where: { id: record.id },
        data: { usedAt: new Date() },
      }),
      this.prisma.user.update({
        where: { id: record.userId },
        data: { passwordHash },
      }),
      this.prisma.userSession.updateMany({
        where: { userId: record.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    await this.audit.log({
      actorId: record.userId,
      action: 'AUTH_PASSWORD_RESET_COMPLETED',
      entityType: 'USER',
      entityId: record.userId,
      ipAddress: meta.ipAddress,
    });

    return {
      message:
        'Mot de passe réinitialisé avec succès. Veuillez vous reconnecter.',
    };
  }

  private async issueVerificationToken(
    userId: string,
    type: TokenType,
    ttlMs: number,
  ): Promise<string> {
    const rawToken = generateOpaqueToken(32);
    const tokenHash = hashToken(rawToken);

    await this.prisma.$transaction([
      this.prisma.verificationToken.updateMany({
        where: { userId, type, usedAt: null },
        data: { usedAt: new Date() },
      }),
      this.prisma.verificationToken.create({
        data: {
          userId,
          type,
          tokenHash,
          expiresAt: new Date(Date.now() + ttlMs),
        },
      }),
    ]);

    return rawToken;
  }

  private async issueSessionTokens(
    user: Prisma.UserGetPayload<{ select: typeof userSummarySelect }>,
    meta: RequestMeta,
  ) {
    const roles = user.roles.map((r) => r.role);
    const accessSecret = this.config.get('JWT_ACCESS_SECRET', { infer: true });
    const accessTtl = this.config.get('JWT_ACCESS_TTL', { infer: true });
    const refreshDays = this.config.get('JWT_REFRESH_TTL_DAYS', {
      infer: true,
    });

    const accessToken = await this.jwtService.signAsync(
      {
        sub: user.id,
        email: user.email,
        roles,
        type: 'access',
      },
      {
        secret: accessSecret,
        expiresIn: accessTtl as `${number}${'s' | 'm' | 'h' | 'd'}`,
      },
    );

    const refreshToken = generateOpaqueToken(48);
    const expiresAt = new Date(
      Date.now() + refreshDays * 24 * 60 * 60 * 1000,
    );

    await this.prisma.userSession.create({
      data: {
        userId: user.id,
        refreshTokenHash: hashToken(refreshToken),
        userAgent: meta.userAgent ?? null,
        ipAddress: meta.ipAddress ?? null,
        expiresAt,
      },
    });

    return {
      accessToken,
      refreshToken,
      expiresIn: accessTtl,
      user: this.serializeUser(user),
    };
  }

  private serializeUser(
    user: Prisma.UserGetPayload<{ select: typeof userSummarySelect }>,
  ) {
    return {
      id: user.id,
      email: user.email,
      status: user.status,
      emailVerifiedAt: user.emailVerifiedAt,
      createdAt: user.createdAt,
      roles: user.roles.map((r) => r.role),
      profile: user.profile,
    };
  }
}
