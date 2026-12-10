import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import type { Request } from 'express';
import { auditContextFrom } from '../audit/audit';
import type { AuthUser } from '../auth/ownership';
import { Roles } from '../auth/roles.decorator';
import { CreateAllocationDto, ListAllocationsQueryDto } from './allocation.dto';
import {
  AllocationService,
  type AllocationPage,
  type AllocationResult,
} from './allocation.service';
import { IdempotencyService } from './idempotency.service';

type AdminRequest = Request & { authUser?: AuthUser; requestId?: string };

@ApiTags('Administration')
@ApiBearerAuth()
@ApiResponse({ status: 401, description: 'Not authenticated.' })
@ApiResponse({ status: 403, description: 'FORBIDDEN_ROLE: admins only.' })
@Controller('admin/allocations')
@Roles(UserRole.ADMIN)
export class AllocationController {
  constructor(private readonly allocations: AllocationService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Allocate funds to an agent (FR-ADM-05)' })
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'UUID' })
  @ApiResponse({ status: 201, description: 'Allocation completed.' })
  @ApiResponse({ status: 400, description: 'IDEMPOTENCY_KEY_REQUIRED.' })
  @ApiResponse({ status: 404, description: 'Agent not found.' })
  @ApiResponse({ status: 409, description: 'IDEMPOTENCY_IN_PROGRESS.' })
  @ApiResponse({
    status: 422,
    description:
      'AMOUNT_INVALID, NOT_AN_AGENT, RECIPIENT_INACTIVE, IDEMPOTENCY_KEY_REUSED or VALIDATION_FAILED.',
  })
  allocate(
    @Body() body: CreateAllocationDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() request: AdminRequest,
  ): Promise<AllocationResult> {
    const key = IdempotencyService.requireKey(idempotencyKey);
    // JwtAuthGuard always sets authUser before an @Roles route runs.
    const adminId = BigInt(request.authUser!.id);
    return this.allocations.allocate(
      adminId,
      body,
      key,
      auditContextFrom(request, adminId),
    );
  }

  @Get()
  @ApiOperation({
    summary: 'Allocation history by agent and Dhaka date range (FR-ADM-05)',
  })
  @ApiResponse({ status: 200, description: 'One page, newest first.' })
  @ApiResponse({
    status: 422,
    description: 'Invalid filter, or RANGE_TOO_LONG (over 366 days).',
  })
  list(@Query() query: ListAllocationsQueryDto): Promise<AllocationPage> {
    return this.allocations.listAllocations(query);
  }
}
