import { HttpException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { ROLES_KEY } from '../auth/roles.decorator';
import { AllocationController } from './allocation.controller';
import type { AllocationService } from './allocation.service';

const KEY = '6f1c2b7e-3a0d-4f5e-9b1a-0c2d4e6f8a10';

describe('AllocationController', () => {
  const service = {
    allocate: jest.fn().mockResolvedValue('done'),
    listAllocations: jest.fn().mockResolvedValue('page'),
  };
  const controller = new AllocationController(
    service as unknown as AllocationService,
  );
  const request = {
    authUser: { id: '1', role: UserRole.ADMIN },
    ip: '203.0.113.7',
    requestId: '0b6c9f0e-6d1e-4c51-8a7d-2f3b9a1c4e55',
  } as never;
  const body = { agentId: '30', amount: '100.00', note: 'x' };

  it('is admin-only (SRS 1.3)', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AllocationController)).toEqual([
      UserRole.ADMIN,
    ]);
  });

  it('passes the admin, the key and the audit context', async () => {
    await expect(controller.allocate(body, KEY, request)).resolves.toBe('done');
    expect(service.allocate).toHaveBeenCalledWith(1n, body, KEY, {
      actorId: 1n,
      ipAddress: '203.0.113.7',
      requestId: '0b6c9f0e-6d1e-4c51-8a7d-2f3b9a1c4e55',
    });
  });

  it('answers 400 before the service when the key is missing', () => {
    expect(() => controller.allocate(body, undefined, request)).toThrow(
      HttpException,
    );
  });

  it('makes a request ID when the middleware did not run', async () => {
    await controller.allocate(body, KEY, {
      authUser: { id: '1', role: UserRole.ADMIN },
    } as never);
    expect(service.allocate).toHaveBeenLastCalledWith(1n, body, KEY, {
      actorId: 1n,
      ipAddress: null,
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
  });

  it('passes the list query through', async () => {
    const query = { page: 1, size: 20 };
    await expect(controller.list(query)).resolves.toBe('page');
    expect(service.listAllocations).toHaveBeenCalledWith(query);
  });
});
