import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import {
  CreateCommentDto,
  CreatePostDto,
  QueryPostsDto,
  ReactPostDto,
  UpdatePostDto,
} from './dto/news.dto';
import { NewsService } from './news.service';

@Controller('news')
export class NewsController {
  constructor(private readonly newsService: NewsService) {}

  @Public()
  @Get()
  listPosts(
    @Query() query: QueryPostsDto,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.newsService.listPosts(query, user);
  }

  @Public()
  @Get(':id')
  getPost(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.newsService.getPost(id, user);
  }

  @Post()
  createPost(
    @Body() dto: CreatePostDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.newsService.createPost(dto, user);
  }

  @Patch(':id')
  updatePost(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePostDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.newsService.updatePost(id, dto, user);
  }

  @Delete(':id')
  deletePost(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.newsService.deletePost(id, user);
  }

  @Post(':id/comments')
  addComment(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateCommentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.newsService.addComment(id, dto, user);
  }

  @Delete('comments/:commentId')
  deleteComment(
    @Param('commentId', ParseUUIDPipe) commentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.newsService.deleteComment(commentId, user);
  }

  @Post(':id/reactions')
  toggleReaction(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReactPostDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.newsService.toggleReaction(id, dto, user);
  }
}
