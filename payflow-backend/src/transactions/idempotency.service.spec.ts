import { HttpException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { IdempotencyService } from './idempotency.service';

const KEY = '6f1c2b7e-3a0d-4f5e-9b1a-0c2d4e6f8a10';

function setup() {
  const prisma = { $queryRaw: jest.fn(), $executeRaw: jest.fn() };
  return {
    prisma,
    service: new IdempotencyService(prisma as unknown as PrismaService),
  };
}

const bodyOf = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(HttpException);
  return {
    status: (error as HttpException).getStatus(),
    ...((error as HttpException).getResponse() as object),
  };
};

describe('IdempotencyService (FR-TXN-09, BR-09)', () => {
  describe('requireKey', () => {
    it('accepts a UUID and normalises it', () => {
      expect(IdempotencyService.requireKey(` ${KEY.toUpperCase()} `)).toBe(KEY);
    });

    it.each([undefined, '', 'abc', '6f1c2b7e-3a0d-0f5e-9b1a-0c2d4e6f8a10', 42])(
      'answers 400 IDEMPOTENCY_KEY_REQUIRED for %p',
      (header) => {
        expect(() => IdempotencyService.requireKey(header)).toThrow(
          HttpException,
        );
        try {
          IdempotencyService.requireKey(header);
        } catch (error) {
          expect((error as HttpException).getStatus()).toBe(400);
          expect((error as HttpException).getResponse()).toMatchObject({
            code: 'IDEMPOTENCY_KEY_REQUIRED',
          });
        }
      },
    );
  });

  it('hashes method, path and body with SHA-256', () => {
    const hash = IdempotencyService.hashRequest('post', '/x', { a: 1 });
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(IdempotencyService.hashRequest('POST', '/x', { a: 1 })).toBe(hash);
    expect(IdempotencyService.hashRequest('POST', '/x', { a: 2 })).not.toBe(
      hash,
    );
  });

  describe('begin', () => {
    it('lets a new key run', async () => {
      const { service, prisma } = setup();
      prisma.$queryRaw.mockResolvedValueOnce([{ key: KEY }]);

      await expect(service.begin(1n, KEY, 'h')).resolves.toBeNull();
    });

    it('replays a finished key with the same body', async () => {
      const { service, prisma } = setup();
      prisma.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([
        {
          requestHash: 'h',
          state: 'DONE',
          responseCode: 201,
          responseBody: { reference: 'PF-1' },
        },
      ]);

      await expect(service.begin(1n, KEY, 'h')).resolves.toEqual({
        status: 201,
        body: { reference: 'PF-1' },
      });
    });

    it('answers 422 IDEMPOTENCY_KEY_REUSED for another body', async () => {
      const { service, prisma } = setup();
      prisma.$queryRaw
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          { requestHash: 'other', state: 'DONE', responseCode: 201 },
        ]);

      expect(await bodyOf(service.begin(1n, KEY, 'h'))).toMatchObject({
        status: 422,
        code: 'IDEMPOTENCY_KEY_REUSED',
      });
    });

    it('answers 409 IDEMPOTENCY_IN_PROGRESS while the first is running', async () => {
      const { service, prisma } = setup();
      prisma.$queryRaw
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          { requestHash: 'h', state: 'IN_PROGRESS', responseCode: null },
        ]);

      expect(await bodyOf(service.begin(1n, KEY, 'h'))).toMatchObject({
        status: 409,
        code: 'IDEMPOTENCY_IN_PROGRESS',
      });
    });

    it('claims again when the key was released in between', async () => {
      const { service, prisma } = setup();
      prisma.$queryRaw
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ key: KEY }]);

      await expect(service.begin(1n, KEY, 'h')).resolves.toBeNull();
    });

    it('gives up with 409 when the key keeps vanishing', async () => {
      const { service, prisma } = setup();
      prisma.$queryRaw.mockResolvedValue([]);

      expect(await bodyOf(service.begin(1n, KEY, 'h'))).toMatchObject({
        status: 409,
      });
    });
  });

  it('stores the final answer through the given client', async () => {
    const { service, prisma } = setup();
    const tx = { $executeRaw: jest.fn() };

    await service.complete(tx as never, 1n, KEY, {
      status: 201,
      body: { a: 1 },
    });

    expect(tx.$executeRaw).toHaveBeenCalled();
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    const values = tx.$executeRaw.mock.calls[0].slice(1);
    expect(values).toEqual([201, '{"a":1}', 1n, KEY]);
  });

  it('releases an unfinished key', async () => {
    const { service, prisma } = setup();

    await service.release(1n, KEY);

    const [sql, ...values] = prisma.$executeRaw.mock.calls[0];
    expect((sql as string[]).join('?')).toContain("state = 'IN_PROGRESS'");
    expect(values).toEqual([1n, KEY]);
  });
});
