import { Test } from '@nestjs/testing';
import { CardsController } from './cards.controller';
import { CardsService } from './cards.service';

describe('CardsController', () => {
  let controller: CardsController;
  const service = {
    create: jest.fn(),
    findAll: jest.fn(),
    update: jest.fn(),
    archive: jest.fn(),
    remove: jest.fn(),
    linkSharedLimit: jest.fn(),
    changeSharedLimit: jest.fn(),
    unlinkSharedLimit: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      controllers: [CardsController],
      providers: [{ provide: CardsService, useValue: service }],
    }).compile();
    controller = moduleRef.get(CardsController);
  });

  it('delegates create to the service', async () => {
    const dto = { name: 'x', bank: 'x', creditLimitPaise: 1000, openingDate: '2026-01-01', billingDay: 1, dueDay: 1 };
    service.create.mockResolvedValue({ id: 'card-1' });
    await expect(controller.create(dto)).resolves.toEqual({ id: 'card-1' });
    expect(service.create).toHaveBeenCalledWith(dto);
  });

  it('treats includeArchived as a boolean derived from the "true" string, defaulting to false', async () => {
    service.findAll.mockResolvedValue([]);
    await controller.findAll(undefined);
    expect(service.findAll).toHaveBeenCalledWith(false);

    await controller.findAll('true');
    expect(service.findAll).toHaveBeenCalledWith(true);

    await controller.findAll('false');
    expect(service.findAll).toHaveBeenCalledWith(false);
  });

  it('delegates update with the id and body separately', async () => {
    service.update.mockResolvedValue({ id: 'card-1', name: 'Renamed' });
    await controller.update('card-1', { name: 'Renamed' });
    expect(service.update).toHaveBeenCalledWith('card-1', { name: 'Renamed' });
  });

  it('delegates archive by id', async () => {
    service.archive.mockResolvedValue({ id: 'card-1', archivedAt: '2026-06-01' });
    await controller.archive('card-1');
    expect(service.archive).toHaveBeenCalledWith('card-1');
  });

  it('delegates each shared-limit operation with the id and body', async () => {
    await controller.linkSharedLimit('card-1', { withCardId: 'card-2' });
    await controller.changeSharedLimit('card-1', { limitPaise: 5 });
    await controller.unlinkSharedLimit('card-1', { creditLimitPaise: 6, confirmCreditLimitPaise: 6 });
    expect(service.linkSharedLimit).toHaveBeenCalledWith('card-1', { withCardId: 'card-2' });
    expect(service.changeSharedLimit).toHaveBeenCalledWith('card-1', { limitPaise: 5 });
    expect(service.unlinkSharedLimit).toHaveBeenCalledWith('card-1', { creditLimitPaise: 6, confirmCreditLimitPaise: 6 });
  });

  it('delegates remove by id', async () => {
    service.remove.mockResolvedValue(undefined);
    await controller.remove('card-1');
    expect(service.remove).toHaveBeenCalledWith('card-1');
  });
});
