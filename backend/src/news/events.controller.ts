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
import { CampusRole } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import {
  CreateEventDto,
  QueryEventsDto,
  UpdateEventDto,
} from './dto/news.dto';
import { NewsService } from './news.service';

@Controller('events')
export class EventsController {
  constructor(private readonly newsService: NewsService) {}

  @Public()
  @Get()
  listEvents(@Query() query: QueryEventsDto) {
    return this.newsService.listEvents(query);
  }

  @Roles(
    CampusRole.ADMINISTRATION,
    CampusRole.TEACHER,
    CampusRole.COMMUNITY_MANAGER,
    CampusRole.SUPER_ADMIN,
  )
  @Post()
  createEvent(
    @Body() dto: CreateEventDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.newsService.createEvent(dto, user);
  }

  @Patch(':id')
  updateEvent(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEventDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.newsService.updateEvent(id, dto, user);
  }

  @Delete(':id')
  deleteEvent(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.newsService.deleteEvent(id, user);
  }
}
