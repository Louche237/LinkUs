import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { AccountStatus } from '@prisma/client';
import type { Request } from 'express';
import type { Env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import type { AuthenticatedUser } from '../interfaces/authenticated-user.interface';

interface AccessTokenPayload {
  sub: string;
  email: string;
  type: 'access';
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService<Env, true>,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthenticatedUser }>();

    const token = this.extractBearerToken(request);
    if (!token) {
      if (isPublic) {
        return true;
      }
      throw new UnauthorizedException('Jeton d’authentification manquant.');
    }

    let payload: AccessTokenPayload;
    try {
      payload = await this.jwtService.verifyAsync<AccessTokenPayload>(token, {
        secret: this.config.get('JWT_ACCESS_SECRET', { infer: true }),
      });
    } catch {
      if (isPublic) {
        return true;
      }
      throw new UnauthorizedException('Jeton invalide ou expiré.');
    }

    if (payload.type !== 'access' || !payload.sub) {
      if (isPublic) {
        return true;
      }
      throw new UnauthorizedException('Type de jeton invalide.');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        status: true,
        roles: { select: { role: true } },
      },
    });

    if (!user) {
      if (isPublic) {
        return true;
      }
      throw new UnauthorizedException('Compte introuvable.');
    }

    if (user.status !== AccountStatus.ACTIVE) {
      if (isPublic) {
        return true;
      }
      const message =
        user.status === AccountStatus.SUSPENDED
          ? 'Ce compte est suspendu.'
          : 'Veuillez vérifier votre adresse e-mail avant de continuer.';
      throw new ForbiddenException(message);
    }

    request.user = {
      id: user.id,
      email: user.email,
      status: user.status,
      roles: user.roles.map((r) => r.role),
    };

    return true;
  }

  private extractBearerToken(request: Request): string | undefined {
    const authHeader = request.headers.authorization;
    if (!authHeader) return undefined;
    const [scheme, token] = authHeader.split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) {
      return undefined;
    }
    return token;
  }
}
