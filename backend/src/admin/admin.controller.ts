import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CampusRole } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../common/interfaces/authenticated-user.interface';
import { AdminService } from './admin.service';
import {
  CreateReportDto,
  QueryAdminUsersDto,
  QueryAuditLogsDto,
  QueryReportsDto,
  ResolveReportDto,
  UpdateUserRolesDto,
  UpdateUserStatusDto,
} from './dto/admin.dto';

@Controller()
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Post('reports')
  createReport(
    @Body() dto: CreateReportDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.adminService.createReport(dto, user.id);
  }

  @Roles(CampusRole.MODERATOR, CampusRole.ADMINISTRATION, CampusRole.SUPER_ADMIN)
  @Get('admin/reports')
  listReports(@Query() query: QueryReportsDto) {
    return this.adminService.listReports(query);
  }

  @Roles(CampusRole.MODERATOR, CampusRole.ADMINISTRATION, CampusRole.SUPER_ADMIN)
  @Patch('admin/reports/:id')
  resolveReport(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveReportDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.adminService.resolveReport(id, dto, user);
  }

  @Roles(CampusRole.ADMINISTRATION, CampusRole.SUPER_ADMIN)
  @Get('admin/users')
  listUsers(@Query() query: QueryAdminUsersDto) {
    return this.adminService.listUsers(query);
  }

  @Roles(CampusRole.ADMINISTRATION, CampusRole.SUPER_ADMIN)
  @Patch('admin/users/:id/status')
  updateUserStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserStatusDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.adminService.updateUserStatus(id, dto, user);
  }

  @Roles(CampusRole.SUPER_ADMIN)
  @Patch('admin/users/:id/roles')
  updateUserRoles(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserRolesDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.adminService.updateUserRoles(id, dto, user);
  }

  @Roles(CampusRole.ADMINISTRATION, CampusRole.SUPER_ADMIN)
  @Get('admin/audit-logs')
  listAuditLogs(@Query() query: QueryAuditLogsDto) {
    return this.adminService.listAuditLogs(query);
  }

  @Roles(CampusRole.MODERATOR, CampusRole.ADMINISTRATION, CampusRole.SUPER_ADMIN)
  @Get('admin/stats')
  getStats() {
    return this.adminService.getStats();
  }
}
