import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { AccountService, maskName } from './account.service';

function serviceWith(
  wallet: unknown,
  queryRaw = jest.fn(),
  lookupUser = jest.fn(),
) {
  const prisma = {
    wallet: { findUnique: jest.fn().mockResolvedValue(wallet) },
    user: { findFirst: lookupUser },
    $queryRaw: queryRaw,
  };
  return new AccountService(prisma as unknown as PrismaService);
}

describe('AccountService', () => {
  it('returns the balance as a two-decimal string', async () => {
    const service = serviceWith({
      balance: new Prisma.Decimal(0),
      user: { mobile: '01811112222' },
    });

    await expect(service.getWallet(7n)).resolves.toEqual({
      walletNumber: '01811112222',
      balance: '0.00',
    });
  });

  it('answers 404 when the account has no wallet', async () => {
    await expect(serviceWith(null).getWallet(7n)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('previews only an active customer and masks their name', async () => {
    const lookupUser = jest.fn().mockResolvedValue({
      fullName: 'Rahim Uddin',
      mobile: '01711000001',
      role: 'CUSTOMER',
      status: 'ACTIVE',
    });
    const service = serviceWith(null, jest.fn(), lookupUser);

    await expect(service.lookupWallet('01711000001')).resolves.toEqual({
      walletNumber: '01711000001',
      name: 'Rahim U***',
      role: 'CUSTOMER',
    });
    expect(lookupUser).toHaveBeenCalledWith({
      where: {
        mobile: '01711000001',
        role: 'CUSTOMER',
        wallet: { isNot: null },
      },
      select: { fullName: true, mobile: true, role: true, status: true },
    });
  });

  it('returns a clear error for an inactive customer wallet', async () => {
    const lookupUser = jest.fn().mockResolvedValue({
      fullName: 'Karim Hossain',
      mobile: '01711000002',
      role: 'CUSTOMER',
      status: 'INACTIVE',
    });
    const service = serviceWith(null, jest.fn(), lookupUser);

    await expect(service.lookupWallet('01711000002')).rejects.toMatchObject({
      status: 422,
      response: expect.objectContaining({ code: 'RECIPIENT_INACTIVE' }),
    });
  });

  it('does not disclose unknown or non-customer wallets', async () => {
    const service = serviceWith(
      null,
      jest.fn(),
      jest.fn().mockResolvedValue(null),
    );

    await expect(service.lookupWallet('01711000001')).rejects.toMatchObject({
      status: 422,
      response: expect.objectContaining({ code: 'INVALID_RECIPIENT' }),
    });
  });

  it('returns an empty page without querying when there is no wallet', async () => {
    const queryRaw = jest.fn();

    await expect(
      serviceWith(null, queryRaw).listTransactions(7n, { page: 1, size: 5 }),
    ).resolves.toEqual({
      items: [],
      page: 1,
      size: 5,
      total: 0,
      totalPages: 0,
    });
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('masks only the other party and names the treasury', async () => {
    const queryRaw = jest
      .fn()
      .mockResolvedValueOnce([{ total: 1 }])
      .mockResolvedValueOnce([
        {
          reference: 'PF-20261110-7Q2K9XAB',
          type: 'ALLOCATION',
          status: 'COMPLETED',
          amount: '100.00',
          outgoing: false,
          senderNumber: null,
          senderName: null,
          receiverNumber: '01811112222',
          receiverName: 'Test Agent',
          balanceAfter: '100.00',
          createdAt: new Date('2026-11-10T08:15:02.000Z'),
        },
      ]);

    const page = await serviceWith({ id: 3n }, queryRaw).listTransactions(7n, {
      page: 1,
      size: 5,
    });

    expect(page.items[0]).toMatchObject({
      direction: 'IN',
      sender: { walletNumber: null, name: 'Treasury' },
      receiver: { name: 'Test Agent' },
    });
    expect(maskName('Karim Hossain')).toBe('Karim H***');
    expect(maskName('Karim')).toBe('K***');
  });
});

describe('AccountService.getProfile (FR-ADM-03)', () => {
  const profileOf = (role: string, mustResetPw: boolean) => {
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          fullName: 'Someone',
          mobile: '01711000001',
          email: 'someone@example.com',
          role,
          status: 'ACTIVE',
          mustResetPw,
        }),
      },
    };
    return new AccountService(prisma as unknown as PrismaService).getProfile(
      7n,
    );
  };

  it('reports the reset for an agent who must still set a password', async () => {
    await expect(profileOf('AGENT', true)).resolves.toMatchObject({
      role: 'AGENT',
      mustResetPw: true,
    });
  });

  it.each(['ADMIN', 'CUSTOMER', 'MERCHANT'])(
    'never reports a reset for an %s',
    async (role) => {
      await expect(profileOf(role, true)).resolves.toMatchObject({
        mustResetPw: false,
      });
    },
  );
});
