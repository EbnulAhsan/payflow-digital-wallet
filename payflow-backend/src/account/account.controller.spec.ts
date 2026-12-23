import { UserRole } from '@prisma/client';
import { ROLES_KEY } from '../auth/roles.decorator';
import { AccountController } from './account.controller';
import type { AccountService } from './account.service';

describe('AccountController.lookupWallet (FR-WAL-03)', () => {
  const service = {
    lookupWallet: jest.fn().mockResolvedValue({ name: 'Rahim U***' }),
  };
  const controller = new AccountController(
    service as unknown as AccountService,
  );

  it('is available only to customers and agents', () => {
    const handler = Object.getOwnPropertyDescriptor(
      AccountController.prototype,
      'lookupWallet',
    )!.value as object;

    expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual([
      UserRole.CUSTOMER,
      UserRole.AGENT,
    ]);
  });

  it('looks up the requested wallet number', async () => {
    await controller.lookupWallet({ number: '01711000001' });

    expect(service.lookupWallet).toHaveBeenCalledWith('01711000001');
  });
});
