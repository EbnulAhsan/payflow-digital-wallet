import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Roles } from '../auth/roles.decorator';
import { ListAuditLogsQueryDto } from './audit-log.dto';
import { AuditLogService, type AuditLogPage } from './audit-log.service';

@ApiTags('Administration')
@ApiBearerAuth()
@ApiResponse({ status: 401, description: 'Not authenticated.' })
@ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE: admins only.' })
@Controller('admin/audit-logs')
@Roles(UserRole.ADMIN)
export class AuditLogController {
  constructor(private readonly auditLogs: AuditLogService) {}

  @Get()
  @ApiOperation({
    summary: 'Audit trail by actor, action, entity and date (FR-ADM-07)',
  })
  @ApiResponse({ status: 200, description: 'One page, newest first.' })
  @ApiResponse({
    status: 422,
    description: 'Invalid filter, or RANGE_TOO_LONG (over 366 days).',
  })
  list(@Query() query: ListAuditLogsQueryDto): Promise<AuditLogPage> {
    return this.auditLogs.list(query);
  }
}
