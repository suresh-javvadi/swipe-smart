import { ValidationPipe } from '@nestjs/common';
import { CardNetwork } from '../../generated/prisma/enums';
import { CreateCardDto } from './create-card.dto';
import { UpdateCardDto } from './update-card.dto';

// The same options as main.ts.
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const card = { name: 'NEO', bank: 'Axis', creditLimitPaise: 100, openingDate: '2026-01-01', billingDay: 5, dueDay: 20 };
const create = (network: unknown) => pipe.transform({ ...card, network }, { type: 'body', metatype: CreateCardDto });
const update = (network: unknown) => pipe.transform({ network }, { type: 'body', metatype: UpdateCardDto });

describe('card network validation', () => {
  it.each([...Object.values(CardNetwork), null, undefined])('accepts %p', async (network) => {
    await expect(create(network)).resolves.toMatchObject({ network });
    await expect(update(network)).resolves.toMatchObject({ network });
  });

  it.each(['Visa', 'MAESTRO', '', 1])('rejects %p', async (network) => {
    await expect(create(network)).rejects.toThrow();
    await expect(update(network)).rejects.toThrow();
  });
});
