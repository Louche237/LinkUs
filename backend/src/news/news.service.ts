import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CampusRole,
  NotificationType,
  PostStatus,
  Prisma,
  ReactionType,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { buildPagination, paginatedResponse } from '../common/dto/pagination-query.dto';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type {
  CreateCommentDto,
  CreateEventDto,
  CreatePostDto,
  QueryEventsDto,
  QueryPostsDto,
  ReactPostDto,
  UpdateEventDto,
  UpdatePostDto,
} from './dto/news.dto';

const OFFICIAL_PUBLISHERS: CampusRole[] = [
  CampusRole.ADMINISTRATION,
  CampusRole.TEACHER,
  CampusRole.SUPER_ADMIN,
];

const MODERATORS: CampusRole[] = [
  CampusRole.MODERATOR,
  CampusRole.ADMINISTRATION,
  CampusRole.SUPER_ADMIN,
];

@Injectable()
export class NewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async listPosts(query: QueryPostsDto, currentUser?: AuthenticatedUser) {
    const { page, limit, skip, take } = buildPagination(
      query.page,
      query.limit,
    );

    const where: Prisma.PostWhereInput = {
      status: PostStatus.PUBLISHED,
      ...(query.category ? { category: query.category } : {}),
      ...(query.isOfficial !== undefined
        ? { isOfficial: query.isOfficial }
        : {}),
      ...(query.search?.trim()
        ? {
            OR: [
              { title: { contains: query.search.trim(), mode: 'insensitive' } },
              {
                content: { contains: query.search.trim(), mode: 'insensitive' },
              },
            ],
          }
        : {}),
    };

    const [posts, total] = await Promise.all([
      this.prisma.post.findMany({
        where,
        orderBy: [{ isPinned: 'desc' }, { publishedAt: 'desc' }],
        skip,
        take,
        include: {
          author: {
            select: {
              id: true,
              profile: { select: { firstName: true, lastName: true } },
            },
          },
          event: true,
          _count: {
            select: {
              comments: { where: { isHidden: false } },
              reactions: true,
            },
          },
          ...(currentUser
            ? {
                reactions: {
                  where: { userId: currentUser.id },
                  select: { type: true },
                },
              }
            : {}),
        },
      }),
      this.prisma.post.count({ where }),
    ]);

    const items = posts.map((post) => {
      const { reactions, ...rest } = post as typeof post & {
        reactions?: { type: ReactionType }[];
      };
      return {
        ...rest,
        myReaction: reactions?.[0]?.type ?? null,
      };
    });

    return paginatedResponse(items, total, page, limit);
  }

  async getPost(postId: string, currentUser?: AuthenticatedUser) {
    const post = await this.prisma.post.findUnique({
      where: { id: postId },
      include: {
        author: {
          select: {
            id: true,
            profile: { select: { firstName: true, lastName: true } },
          },
        },
        event: true,
        comments: {
          where: { isHidden: false },
          orderBy: { createdAt: 'asc' },
          include: {
            author: {
              select: {
                id: true,
                profile: { select: { firstName: true, lastName: true } },
              },
            },
          },
        },
        _count: {
          select: {
            comments: { where: { isHidden: false } },
            reactions: true,
          },
        },
      },
    });

    if (!post) {
      throw new NotFoundException('Publication introuvable.');
    }

    if (
      post.status !== PostStatus.PUBLISHED &&
      post.authorId !== currentUser?.id &&
      !this.hasAnyRole(currentUser, MODERATORS)
    ) {
      throw new ForbiddenException('Accès refusé à cette publication.');
    }

    const myReaction = currentUser
      ? await this.prisma.postReaction.findUnique({
          where: { postId_userId: { postId, userId: currentUser.id } },
          select: { type: true },
        })
      : null;

    return {
      ...post,
      myReaction: myReaction?.type ?? null,
    };
  }

  async createPost(dto: CreatePostDto, user: AuthenticatedUser) {
    const canPublishOfficial = this.hasAnyRole(user, OFFICIAL_PUBLISHERS);
    const isOfficial = Boolean(dto.isOfficial);

    if (isOfficial && !canPublishOfficial) {
      throw new ForbiddenException(
        'Seuls les comptes habilités (administration/enseignants) peuvent publier une annonce officielle.',
      );
    }

    if (dto.isPinned && !this.hasAnyRole(user, [...OFFICIAL_PUBLISHERS, CampusRole.MODERATOR])) {
      throw new ForbiddenException(
        'Seuls les responsables ou modérateurs peuvent épingler une publication.',
      );
    }

    const status = dto.status ?? PostStatus.PUBLISHED;
    const isImportant = Boolean(dto.isImportant) && canPublishOfficial;

    const post = await this.prisma.post.create({
      data: {
        title: dto.title.trim(),
        content: dto.content.trim(),
        category: dto.category,
        isOfficial,
        isPinned: Boolean(dto.isPinned),
        isImportant,
        status,
        externalLink: dto.externalLink?.trim() || null,
        mediaUrls: dto.mediaUrls ?? [],
        attachmentKeys: dto.attachmentKeys ?? [],
        authorId: user.id,
        publishedAt: status === PostStatus.PUBLISHED ? new Date() : null,
      },
      include: {
        author: {
          select: {
            id: true,
            profile: { select: { firstName: true, lastName: true } },
          },
        },
      },
    });

    await this.audit.log({
      actorId: user.id,
      action: 'POST_CREATED',
      entityType: 'POST',
      entityId: post.id,
      metadata: { isOfficial, isImportant, status },
    });

    if (
      status === PostStatus.PUBLISHED &&
      isOfficial &&
      isImportant
    ) {
      await this.notifications.broadcastOfficialAnnouncement(
        post.title,
        post.content.slice(0, 180),
        `/news/${post.id}`,
        user.id,
      );
    }

    return post;
  }

  async updatePost(postId: string, dto: UpdatePostDto, user: AuthenticatedUser) {
    const existing = await this.prisma.post.findUnique({ where: { id: postId } });
    if (!existing) {
      throw new NotFoundException('Publication introuvable.');
    }

    const isOwner = existing.authorId === user.id;
    const isModerator = this.hasAnyRole(user, MODERATORS);
    if (!isOwner && !isModerator) {
      throw new ForbiddenException(
        'Vous ne pouvez pas modifier cette publication.',
      );
    }

    if (
      (dto.isPinned !== undefined || dto.isImportant !== undefined) &&
      !isModerator &&
      !this.hasAnyRole(user, OFFICIAL_PUBLISHERS)
    ) {
      throw new ForbiddenException(
        'Droits insuffisants pour modifier la mise en avant.',
      );
    }

    const nextStatus = dto.status ?? existing.status;
    const publishedAt =
      nextStatus === PostStatus.PUBLISHED && !existing.publishedAt
        ? new Date()
        : existing.publishedAt;

    const updated = await this.prisma.post.update({
      where: { id: postId },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.content !== undefined ? { content: dto.content.trim() } : {}),
        ...(dto.category !== undefined ? { category: dto.category } : {}),
        ...(dto.isPinned !== undefined ? { isPinned: dto.isPinned } : {}),
        ...(dto.isImportant !== undefined
          ? { isImportant: dto.isImportant }
          : {}),
        ...(dto.externalLink !== undefined
          ? { externalLink: dto.externalLink.trim() || null }
          : {}),
        ...(dto.mediaUrls !== undefined ? { mediaUrls: dto.mediaUrls } : {}),
        status: nextStatus,
        publishedAt,
      },
    });

    await this.audit.log({
      actorId: user.id,
      action: 'POST_UPDATED',
      entityType: 'POST',
      entityId: postId,
      metadata: { status: nextStatus },
    });

    return updated;
  }

  async deletePost(postId: string, user: AuthenticatedUser) {
    const existing = await this.prisma.post.findUnique({ where: { id: postId } });
    if (!existing) {
      throw new NotFoundException('Publication introuvable.');
    }

    if (
      existing.authorId !== user.id &&
      !this.hasAnyRole(user, MODERATORS)
    ) {
      throw new ForbiddenException(
        'Vous ne pouvez pas supprimer cette publication.',
      );
    }

    await this.prisma.post.delete({ where: { id: postId } });

    await this.audit.log({
      actorId: user.id,
      action: 'POST_DELETED',
      entityType: 'POST',
      entityId: postId,
    });

    return { message: 'Publication supprimée.' };
  }

  async addComment(
    postId: string,
    dto: CreateCommentDto,
    user: AuthenticatedUser,
  ) {
    const post = await this.prisma.post.findUnique({
      where: { id: postId },
      select: { id: true, status: true, authorId: true, title: true },
    });
    if (!post || post.status !== PostStatus.PUBLISHED) {
      throw new NotFoundException('Publication introuvable.');
    }

    const comment = await this.prisma.postComment.create({
      data: {
        postId,
        authorId: user.id,
        content: dto.content.trim(),
      },
      include: {
        author: {
          select: {
            id: true,
            profile: { select: { firstName: true, lastName: true } },
          },
        },
      },
    });

    if (post.authorId !== user.id) {
      await this.notifications.notifyUser({
        userId: post.authorId,
        type: NotificationType.POST_COMMENT,
        title: 'Nouveau commentaire',
        body: `Un commentaire a été ajouté sur « ${post.title} ».`,
        link: `/news/${postId}`,
      });
    }

    return comment;
  }

  async deleteComment(commentId: string, user: AuthenticatedUser) {
    const comment = await this.prisma.postComment.findUnique({
      where: { id: commentId },
    });
    if (!comment) {
      throw new NotFoundException('Commentaire introuvable.');
    }

    if (
      comment.authorId !== user.id &&
      !this.hasAnyRole(user, MODERATORS)
    ) {
      throw new ForbiddenException(
        'Vous ne pouvez pas supprimer ce commentaire.',
      );
    }

    await this.prisma.postComment.delete({ where: { id: commentId } });
    return { message: 'Commentaire supprimé.' };
  }

  async toggleReaction(
    postId: string,
    dto: ReactPostDto,
    user: AuthenticatedUser,
  ) {
    const post = await this.prisma.post.findUnique({
      where: { id: postId },
      select: { id: true, status: true },
    });
    if (!post || post.status !== PostStatus.PUBLISHED) {
      throw new NotFoundException('Publication introuvable.');
    }

    const reactionType = dto.type ?? ReactionType.LIKE;
    const existing = await this.prisma.postReaction.findUnique({
      where: { postId_userId: { postId, userId: user.id } },
    });

    if (existing && existing.type === reactionType) {
      await this.prisma.postReaction.delete({
        where: { postId_userId: { postId, userId: user.id } },
      });
      return { postId, reacted: false, type: null };
    }

    await this.prisma.postReaction.upsert({
      where: { postId_userId: { postId, userId: user.id } },
      update: { type: reactionType },
      create: { postId, userId: user.id, type: reactionType },
    });

    return { postId, reacted: true, type: reactionType };
  }

  async listEvents(query: QueryEventsDto) {
    const { page, limit, skip, take } = buildPagination(
      query.page,
      query.limit,
    );

    const startsAtFilter: Prisma.DateTimeFilter = {};
    if (query.upcomingOnly) {
      startsAtFilter.gte = new Date();
    } else {
      if (query.from) startsAtFilter.gte = new Date(query.from);
      if (query.to) startsAtFilter.lte = new Date(query.to);
    }

    const where: Prisma.CampusEventWhereInput = {
      ...(query.eventType ? { eventType: query.eventType } : {}),
      ...(Object.keys(startsAtFilter).length > 0
        ? { startsAt: startsAtFilter }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.campusEvent.findMany({
        where,
        orderBy: { startsAt: 'asc' },
        skip,
        take,
        include: {
          organizer: {
            select: {
              id: true,
              profile: { select: { firstName: true, lastName: true } },
            },
          },
          post: { select: { id: true, title: true } },
        },
      }),
      this.prisma.campusEvent.count({ where }),
    ]);

    return paginatedResponse(items, total, page, limit);
  }

  async createEvent(dto: CreateEventDto, user: AuthenticatedUser) {
    const startsAt = new Date(dto.startsAt);
    const endsAt = dto.endsAt ? new Date(dto.endsAt) : null;
    if (endsAt && endsAt < startsAt) {
      throw new BadRequestException(
        'La date de fin doit être postérieure à la date de début.',
      );
    }

    const isOfficial =
      Boolean(dto.isOfficial) && this.hasAnyRole(user, OFFICIAL_PUBLISHERS);

    if (dto.isOfficial && !isOfficial) {
      throw new ForbiddenException(
        'Seuls les comptes habilités peuvent créer un événement officiel.',
      );
    }

    if (dto.postId) {
      const post = await this.prisma.post.findUnique({
        where: { id: dto.postId },
      });
      if (!post) throw new NotFoundException('Publication liée introuvable.');
    }

    const event = await this.prisma.campusEvent.create({
      data: {
        title: dto.title.trim(),
        description: dto.description?.trim() || null,
        eventType: dto.eventType,
        location: dto.location?.trim() || null,
        startsAt,
        endsAt,
        isOfficial,
        postId: dto.postId ?? null,
        organizerId: user.id,
      },
    });

    await this.audit.log({
      actorId: user.id,
      action: 'CAMPUS_EVENT_CREATED',
      entityType: 'CAMPUS_EVENT',
      entityId: event.id,
    });

    return event;
  }

  async updateEvent(
    eventId: string,
    dto: UpdateEventDto,
    user: AuthenticatedUser,
  ) {
    const existing = await this.prisma.campusEvent.findUnique({
      where: { id: eventId },
    });
    if (!existing) {
      throw new NotFoundException('Événement introuvable.');
    }

    if (
      existing.organizerId !== user.id &&
      !this.hasAnyRole(user, MODERATORS)
    ) {
      throw new ForbiddenException(
        'Vous ne pouvez pas modifier cet événement.',
      );
    }

    const startsAt = dto.startsAt ? new Date(dto.startsAt) : existing.startsAt;
    const endsAt =
      dto.endsAt !== undefined ? new Date(dto.endsAt) : existing.endsAt;

    if (endsAt && endsAt < startsAt) {
      throw new BadRequestException(
        'La date de fin doit être postérieure à la date de début.',
      );
    }

    return this.prisma.campusEvent.update({
      where: { id: eventId },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description.trim() || null }
          : {}),
        ...(dto.eventType !== undefined ? { eventType: dto.eventType } : {}),
        ...(dto.location !== undefined
          ? { location: dto.location.trim() || null }
          : {}),
        startsAt,
        endsAt,
      },
    });
  }

  async deleteEvent(eventId: string, user: AuthenticatedUser) {
    const existing = await this.prisma.campusEvent.findUnique({
      where: { id: eventId },
    });
    if (!existing) {
      throw new NotFoundException('Événement introuvable.');
    }

    if (
      existing.organizerId !== user.id &&
      !this.hasAnyRole(user, MODERATORS)
    ) {
      throw new ForbiddenException(
        'Vous ne pouvez pas supprimer cet événement.',
      );
    }

    await this.prisma.campusEvent.delete({ where: { id: eventId } });
    return { message: 'Événement supprimé.' };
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
