import { HttpException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ROLES_KEY } from '../auth/roles.decorator';
import { CashInController } from './cash-in.controller';
import { CashInDto } from './cash-in.dto';
import type { CashInService } from './cash-in.service';

const KEY = '6f1c2b7e-3a0d-4f5e-9b1a-0c2d4e6f8a10';

describe('CashInController', () => {
  const service = { cashIn: jest.fn().mockResolvedValue('done') };
  const controller = new CashInController(service as unknown as CashInService);
  const request = {
    authUser: { id: '30', role: UserRole.AGENT },
    ip: '203.0.113.7',
    requestId: '0b6c9f0e-6d1e-4c51-8a7d-2f3b9a1c4e55',
  } as never;
  const body = { toWalletNumber: '01711000001', amount: '500.00' };

  it('is agent-only (SRS 1.3)', () => {
    expect(
      Reflect.getMetadata(
        ROLES_KEY,
        Object.getOwnPropertyDescriptor(CashInController.prototype, 'cashIn')!
          .value as object,
      ),
    ).toEqual([UserRole.AGENT]);
  });

  it('passes the agent, the key and the audit context', async () => {
    await expect(controller.cashIn(body, KEY, request)).resolves.toBe('done');
    expect(service.cashIn).toHaveBeenCalledWith(30n, body, KEY, {
      actorId: 30n,
      ipAddress: '203.0.113.7',
      requestId: '0b6c9f0e-6d1e-4c51-8a7d-2f3b9a1c4e55',
    });
  });

  it('answers 400 before the service when the key is missing', () => {
    expect(() => controller.cashIn(body, undefined, request)).toThrow(
      HttpException,
    );
  });

  it('trims the wallet number and rejects one that is not a mobile', async () => {
    const dto = plainToInstance(CashInDto, {
      toWalletNumber: ' 01711000001 ',
      amount: '500.00',
    });
    expect(dto.toWalletNumber).toBe('01711000001');
    await expect(validate(dto)).resolves.toEqual([]);

    const bad = plainToInstance(CashInDto, { toWalletNumber: 1711000001 });
    await expect(validate(bad)).resolves.toHaveLength(1);
  });
});
