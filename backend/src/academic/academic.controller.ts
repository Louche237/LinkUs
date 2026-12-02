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
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CampusRole } from '@prisma/client';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import { AcademicService } from './academic.service';
import {
  CreateDocumentDto,
  QueryDocumentsDto,
  ValidateDocumentDto,
} from './dto/documents.dto';
import {
  CreateAcademicYearDto,
  CreateLevelDto,
  CreateProgramDto,
  CreateSubjectDto,
  QuerySubjectsDto,
} from './dto/taxonomy.dto';

@Controller('academic')
export class AcademicController {
  constructor(private readonly academicService: AcademicService) {}

  @Public()
  @Get('programs')
  listPrograms() {
    return this.academicService.listPrograms();
  }

  @Roles(CampusRole.ADMINISTRATION, CampusRole.SUPER_ADMIN)
  @Post('programs')
  createProgram(
    @Body() dto: CreateProgramDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.academicService.createProgram(dto, user.id);
  }

  @Public()
  @Get('levels')
  listLevels() {
    return this.academicService.listLevels();
  }

  @Roles(CampusRole.ADMINISTRATION, CampusRole.SUPER_ADMIN)
  @Post('levels')
  createLevel(
    @Body() dto: CreateLevelDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.academicService.createLevel(dto, user.id);
  }

  @Public()
  @Get('years')
  listYears() {
    return this.academicService.listAcademicYears();
  }

  @Roles(CampusRole.ADMINISTRATION, CampusRole.SUPER_ADMIN)
  @Post('years')
  createYear(
    @Body() dto: CreateAcademicYearDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.academicService.createAcademicYear(dto, user.id);
  }

  @Public()
  @Get('subjects')
  listSubjects(@Query() query: QuerySubjectsDto) {
    return this.academicService.listSubjects(query);
  }

  @Roles(CampusRole.ADMINISTRATION, CampusRole.TEACHER, CampusRole.SUPER_ADMIN)
  @Post('subjects')
  createSubject(
    @Body() dto: CreateSubjectDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.academicService.createSubject(dto, user.id);
  }

  @Public()
  @Get('documents')
  listDocuments(
    @Query() query: QueryDocumentsDto,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.academicService.listDocuments(query, user);
  }

  @Get('favorites')
  listFavorites(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: PaginationQueryDto,
  ) {
    return this.academicService.listFavorites(user.id, query);
  }

  @Public()
  @Get('documents/:id')
  getDocument(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.academicService.getDocument(id, user);
  }

  @Post('documents')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 25 * 1024 * 1024 },
    }),
  )
  uploadDocument(
    @Body() dto: CreateDocumentDto,
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.academicService.uploadDocument(dto, file, user);
  }

  @Roles(
    CampusRole.TEACHER,
    CampusRole.MODERATOR,
    CampusRole.ADMINISTRATION,
    CampusRole.SUPER_ADMIN,
  )
  @Patch('documents/:id/validate')
  validateDocument(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ValidateDocumentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.academicService.validateDocument(id, dto, user);
  }

  @Public()
  @Get('documents/:id/download')
  async downloadDocument(
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    const file = await this.academicService.prepareDownload(id, user);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${encodeURIComponent(file.fileName)}"`,
    );
    return new StreamableFile(file.stream);
  }

  @Post('documents/:id/favorite')
  addFavorite(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.academicService.addFavorite(user.id, id);
  }

  @Delete('documents/:id/favorite')
  removeFavorite(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.academicService.removeFavorite(user.id, id);
  }
}
