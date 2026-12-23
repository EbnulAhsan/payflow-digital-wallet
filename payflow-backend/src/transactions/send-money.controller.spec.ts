import { HttpException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ROLES_KEY } from '../auth/roles.decorator';
import { SendMoneyController } from './send-money.controller';
import { SendMoneyDto } from './send-money.dto';
import type { SendMoneyService } from './send-money.service';

const KEY = '6f1c2b7e-3a0d-4f5e-9b1a-0c2d4e6f8a10';

describe('SendMoneyController', () => {
  const service = { send: jest.fn().mockResolvedValue('done') };
  const controller = new SendMoneyController(
    service as unknown as SendMoneyService,
  );
  const request = {
    authUser: { id: '30', role: UserRole.CUSTOMER },
    ip: '203.0.113.7',
    requestId: '0b6c9f0e-6d1e-4c51-8a7d-2f3b9a1c4e55',
  } as never;
  const body: SendMoneyDto = {
    toWalletNumber: '01711000002',
    amount: '3000.00',
    note: 'Rent share',
  };

  it('is customer-only', () => {
    expect(
      Reflect.getMetadata(
        ROLES_KEY,
        Object.getOwnPropertyDescriptor(SendMoneyController.prototype, 'send')!
          .value as object,
      ),
    ).toEqual([UserRole.CUSTOMER]);
  });

  it('passes the sender, idempotency key and audit context', async () => {
    await expect(controller.send(body, KEY, request)).resolves.toBe('done');
    expect(service.send).toHaveBeenCalledWith(30n, body, KEY, {
      actorId: 30n,
      ipAddress: '203.0.113.7',
      requestId: '0b6c9f0e-6d1e-4c51-8a7d-2f3b9a1c4e55',
    });
  });

  it('answers 400 before the service when the key is missing', () => {
    expect(() => controller.send(body, undefined, request)).toThrow(
      HttpException,
    );
  });

  it('trims and validates recipient and note fields', async () => {
    const dto = plainToInstance(SendMoneyDto, {
      toWalletNumber: ' 01711000002 ',
      amount: '3000.00',
      note: ' Rent share ',
    });
    expect(dto.toWalletNumber).toBe('01711000002');
    expect(dto.note).toBe('Rent share');
    await expect(validate(dto)).resolves.toEqual([]);

    const bad = plainToInstance(SendMoneyDto, {
      toWalletNumber: '01711000002',
      amount: '3000.00',
      note: 'x'.repeat(141),
    });
    await expect(validate(bad)).resolves.toHaveLength(1);
  });
});
