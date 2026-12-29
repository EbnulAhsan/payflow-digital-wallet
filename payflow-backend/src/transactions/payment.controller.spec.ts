import { HttpException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ROLES_KEY } from '../auth/roles.decorator';
import { PaymentController } from './payment.controller';
import { PaymentDto } from './payment.dto';
import type { PaymentService } from './payment.service';

const KEY = '6f1c2b7e-3a0d-4f5e-9b1a-0c2d4e6f8a10';

describe('PaymentController', () => {
  const service = { pay: jest.fn().mockResolvedValue('done') };
  const controller = new PaymentController(
    service as unknown as PaymentService,
  );
  const request = {
    authUser: { id: '40', role: UserRole.CUSTOMER },
    ip: '203.0.113.7',
    requestId: '0b6c9f0e-6d1e-4c51-8a7d-2f3b9a1c4e55',
  } as never;
  const body = { toWalletNumber: '01911000001', amount: '1200.00' };

  it('is customer-only (BR-06)', () => {
    expect(
      Reflect.getMetadata(
        ROLES_KEY,
        Object.getOwnPropertyDescriptor(PaymentController.prototype, 'pay')!
          .value as object,
      ),
    ).toEqual([UserRole.CUSTOMER]);
  });

  it('passes the customer, the key and the audit context', async () => {
    await expect(controller.pay(body, KEY, request)).resolves.toBe('done');
    expect(service.pay).toHaveBeenCalledWith(40n, body, KEY, {
      actorId: 40n,
      ipAddress: '203.0.113.7',
      requestId: '0b6c9f0e-6d1e-4c51-8a7d-2f3b9a1c4e55',
    });
  });

  it('answers 400 before the service when the key is missing', () => {
    expect(() => controller.pay(body, undefined, request)).toThrow(
      HttpException,
    );
  });
});

describe('PaymentDto', () => {
  it('trims the wallet number and note', async () => {
    const dto = plainToInstance(PaymentDto, {
      toWalletNumber: ' 01911000001 ',
      amount: '1200.00',
      note: '  Lunch ',
    });
    expect(dto.toWalletNumber).toBe('01911000001');
    expect(dto.note).toBe('Lunch');
    await expect(validate(dto)).resolves.toEqual([]);
  });

  it('rejects a wallet number that is not a mobile', async () => {
    const bad = plainToInstance(PaymentDto, {
      toWalletNumber: 1911000001,
      amount: '1200.00',
    });
    await expect(validate(bad)).resolves.toHaveLength(1);
  });

  it('rejects a note longer than 140 characters', async () => {
    const bad = plainToInstance(PaymentDto, {
      toWalletNumber: '01911000001',
      amount: '1200.00',
      note: 'x'.repeat(141),
    });
    await expect(validate(bad)).resolves.toHaveLength(1);
  });
});
